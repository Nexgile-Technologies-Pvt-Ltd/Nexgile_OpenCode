/**
 * KNW-3 on PostgreSQL: the ways in which somebody could learn of what a colleague keeps for themselves. An Owner of the organisation, an
 * Admin, an Owner of the project and an Editor of it look everywhere; then Pia keeps one of everything for herself, and the jobs of the
 * night run; then they look again. Every answer must be the same to the letter, so no count, no order and no time tells of it either.
 *
 * test/private-area-routes.integration.ts asks every route with the ids of what is kept. This file has what a route alone does not
 * show: lists before and after, live events, notices and emails, the tools of a connected program, copies, and the jobs.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { PROJECT_COPY_PARTS, ROUTES, type AnyRouteDef, type RouteId } from '@nexgile/platform-client'
import { requestFor } from '../../../../test/helpers/isolation.ts'
import { issueTestGrant } from '../../../../test/helpers/oauth.ts'
import { BASE, type Person } from '../../../../test/helpers/two-orgs.ts'
import { emlFile } from '../../../knowledge/__tests__/message-file.ts'
import { runCompare } from '../../../knowledge/copies/compare-job.ts'
import { conversionPlaces, createIngestHandler } from '../../../knowledge/ingest.ts'
import { processExtractor } from '../../../knowledge/extractor.ts'
import { INGEST_JOB, TRANSCRIBE_JOB } from '../../../knowledge/queue.ts'
import { createRemovalHandler } from '../../../knowledge/removal/job.ts'
import { createTranscribeHandler } from '../../../knowledge/recordings/job.ts'
import type { KnowledgeTranscriber } from '../../../knowledge/recordings/transcriber.ts'
import { privateWorld, SECRET, type NoteFile, type PrivateWorld, type Who } from './world.ts'

setDefaultTimeout(120_000)

/** Who looks: everybody who may do most, and a colleague of the same rights as Pia. */
const LOOKING = ['owner', 'admin', 'lead', 'eddie'] as const satisfies readonly Who[]
/** A word of a public file that many of Pia's have too. */
const SHARED_WORD = 'parcels'

let p: PrivateWorld
let area = ''
/** What is there for everybody. */
const open = {} as { file: { id: string }; note: NoteFile; twin: { id: string }; folder: string; feature: string; spec: { id: string; slug: string }; item: string }
/** What Pia keeps, by what it is. */
const kept = {} as Record<'note' | 'second' | 'sameName' | 'sameText' | 'copy' | 'mail' | 'recording' | 'personal', string>
let keptNote: NoteFile

const transcriber: KnowledgeTranscriber = {
  isReady: async () => true,
  async *writeDown() {
    yield { from: 0, to: 60, seconds: 60, lines: [{ start: 1, end: 8, voice: 0, text: `${SECRET} said that the parcels wait.` }] }
    return { 0: 'Speaker 1' }
  },
}

const call = (who: Who, method: string, path: string, body?: unknown) => p.app.call(p.P[who], method, path, body)
async function ok(who: Who, method: string, path: string, body?: unknown) {
  const res = await call(who, method, path, body)
  if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${res.text}`)
  return res.body
}
const context = () => ({ orgId: p.A, db: p.w.t.db, log: p.w.deps.logger, signal: new AbortController().signal, attempt: 1, maxAttempts: 3, now: () => new Date(p.w.clock.now) })

/** Everything that waits, as the worker does it: files are read, recordings written down, files compared with each other. */
async function runAll(): Promise<void> {
  const ingest = createIngestHandler(
    () => ({ objects: p.w.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), config: { fileMaxBytes: 50 * 1024 * 1024, versionsKept: 20, ingestConcurrency: 2 }, enabled: () => true, auditSink: p.w.deps.auditSink }),
    conversionPlaces(() => 2),
  )
  const transcribe = createTranscribeHandler({ objects: p.w.deps.objects, transcriber, enabled: () => true, auditSink: p.w.deps.auditSink })
  for (let round = 0; round < 6; round++) {
    await p.runJobs()
    const jobs = (await p.w.t.admin`select id, kind, payload from jobs where org_id = ${p.A} and status = 'queued' and kind in (${INGEST_JOB}, ${TRANSCRIBE_JOB}) order by created_at, id`) as Array<{ id: string; kind: string; payload: Record<string, unknown> }>
    for (const j of jobs) {
      await (j.kind === TRANSCRIBE_JOB ? transcribe(j.payload, context()) : ingest(j.payload, context()))
      await p.w.t.admin`update jobs set status = 'done' where id = ${j.id}`
    }
  }
  await runCompare(context())
}

// ── looking everywhere ──────────────────────────────────────────────────────

/** The organisation's record of who did what, by ids alone (docs/specs/private-area.md#what-the-numbers-say). */
const IS_THE_RECORD: ReadonlySet<string> = new Set<RouteId>(['audit.list', 'audit.follow', 'audit.export'])

/** The space in use is a sum over the whole organisation, which counts what is private too, and says nothing else of it (the same page). */
const withoutTheSum: Partial<Record<RouteId, (text: string) => string>> = {
  'storage.usage': (text) => text.replace(/"(bytes|objects)":\d+/g, '"$1":0'),
  'usage.summary': (text) => text.replace(/("meter":"storage\.bytes","unit":"bytes","used":)\d+/, (_, used: string) => `${used}0`),
}

/** A download leaves a line in the project's activity, which would then be what changed. private-area-routes.integration.ts asks for them. */
const LEAVES_A_LINE: ReadonlySet<string> = new Set<RouteId>(['specs.downloads.combined', 'specs.archives.project', 'specs.archives.spec', 'specs.changeRequests.export', 'specs.places.export'])

/** Every route that reads something of the organisation and can be asked with the ids of what is there for everybody. */
function lookable(): Array<{ id: string; route: AnyRouteDef; input: { params: Record<string, string>; query?: Record<string, string> } }> {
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
    'specs.areas.readers': [{ documentIds: open.feature }],
    'specs.projectRequests.list': [{ side: 'asked' }],
    'specs.testCaseRules.find': [{ q: SECRET }, { q: SHARED_WORD }],
    'specs.testCases.criteria': [{ specId: open.spec.id }],
    'usage.daily': [{ meter: 'specs.agent_chat_turns' }, { meter: 'members' }],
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

/** Without what is new in each answer: the id of the request, the addresses of stored bytes, and when it was asked. */
const steady = (text: string) =>
  text
    .replace(/"requestId":"[^"]*"/g, '')
    .replace(/([?&](?:X-Amz-[A-Za-z-]+|signature|expires|token|sig|exp)=)[^"&\s]*/gi, '$1')
    .replace(/"(generatedAt|at|now|asOf|serverTime|until|checkedAt)":"\d{4}-[^"]*"/g, '"$1":""')

type Seen = Map<string, string>
async function lookEverywhere(): Promise<Record<string, Seen>> {
  const looks = LOOKING.map(async (who) => {
    const seen: Seen = new Map()
    for (const { id, route, input } of lookable()) {
      const { method, path } = requestFor(route, input)
      const res = await call(who, method, path)
      seen.set(id, `${res.status} ${(withoutTheSum[route.id as RouteId] ?? String)(steady(res.text))}`)
    }
    return [who, seen] as const
  })
  return Object.fromEntries(await Promise.all(looks))
}

/** What a program that this person connected can read: each tool that only reads, asked for what everybody sees. */
async function toolsOf(who: Person): Promise<Seen> {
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

function differences(before: Seen, after: Seen): string[] {
  return [...before].flatMap(([id, text]) => {
    const now = after.get(id) ?? ''
    if (now === text) return []
    let at = 0
    while (text[at] === now[at]) at++
    return [`${id}: …${text.slice(Math.max(0, at - 80), at + 120)}… is now …${now.slice(Math.max(0, at - 80), at + 120)}…`]
  })
}

/** Keeps what an event stream sends until it is closed. */
async function listen(who: Who): Promise<{ text(): string; close(): Promise<void> }> {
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

const notices = async () => (await p.w.t.admin`select user_id as "userId", type, payload::text as payload from notifications order by created_at, id`) as Array<{ userId: string; type: string; payload: string }>
const emails = async () => (await p.w.t.admin`select to_jsonb(e)::text as text from email_outbox e order by created_at, id`) as Array<{ text: string }>

// ── the project, and what Pia keeps ─────────────────────────────────────────

const EVERYBODYS = '# Parcels\n\nThe parcels arrive on Monday. Each of the parcels has a number, and the driver reads it aloud before the door is opened.\n\nAn offer stands for thirty days after it was sent.\n'

beforeAll(async () => {
  p = await privateWorld({ deps: { knowledgeTranscriber: transcriber }, on: ['specs.knowledge_recordings'] })
  const { lead } = p.P
  open.folder = (await ok('lead', 'POST', p.of(p.project.id, '/knowledge-folders'), { name: 'Transport' })).folder.id
  open.file = await p.upload(lead, p.project.id, 'offer.md', EVERYBODYS, open.folder)
  open.twin = await p.upload(lead, p.project.id, 'offer of last year.md', EVERYBODYS.replace('Monday', 'Tuesday'))
  open.note = await p.note(lead, p.project.id, 'Talk.md', '# Talk\n\nWe said that parcels go by train.\n')
  open.feature = (await ok('lead', 'POST', p.of(p.project.id, '/documents'), { kind: 'feature', name: 'delivery', title: 'Delivery' })).id
  const spec = await ok('lead', 'POST', p.of(p.project.id, '/specs'), { name: 'Delivery on Monday', type: 'feature' })
  open.spec = { id: (spec.spec ?? spec).id, slug: (spec.spec ?? spec).slug }
  const item = await ok('lead', 'POST', p.of(p.project.id, '/work-items'), { title: 'Count the parcels' })
  open.item = (item.item ?? item).key
  await ok('lead', 'POST', p.org(`/documents/${open.note.documentId}/comment-threads`), { anchor: { type: 'document' }, body: 'By train?' })
  await runAll()
  // Pia has looked around too, so that nothing new of her comes from that
  for (const path of ['', '/home', '/knowledge', '/menu-counts']) await call('pia', 'GET', p.of(p.project.id, path))
  area = await p.areaOf(p.P.pia)
}, 180_000)
afterAll(() => p?.close(), 60_000)

/** One of everything that can be kept, and everything that can be done with it. */
async function keepEverything(): Promise<void> {
  const { pia, eddie } = p.P
  const ofFile = (id: string, path = '') => p.org(`/knowledge/${id}${path}`)
  const folder = (await ok('pia', 'POST', p.of(area, '/knowledge-folders'), { name: `${SECRET} plans` })).folder.id as string
  keptNote = await p.note(pia, area, `${SECRET} idea.md`, `# ${SECRET}\n\nThe parcels of ${SECRET} go by ship. See [Talk](/documents/${open.note.documentId}) and ${open.item}, and ask @Eddie.\n`, folder)
  kept.note = keptNote.id
  const second = await p.note(pia, area, `${SECRET} more.md`, `# More\n\nAs in [${SECRET} idea](/documents/${keptNote.documentId}).\n`)
  kept.second = second.id
  kept.sameName = (await p.upload(pia, area, 'offer.md', `# Offer\n\nThe offer of ${SECRET} for all parcels.\n`)).id
  kept.sameText = (await p.upload(pia, area, `${SECRET} twin.md`, EVERYBODYS)).id
  kept.personal = (await p.upload(pia, area, `${SECRET} people.md`, `# People\n\nWrite to ada.${SECRET.toLowerCase()}@globex.test or call +49 30 901820.\n`)).id
  kept.mail = (await p.upload(pia, area, `${SECRET}.eml`, emlFile({ subject: `${SECRET} offer`, from: ['Ada', 'ada@acme.test'], to: [['Ben', 'ben@globex.test']], date: '2026-03-05T09:30:00Z', text: `The offer of ${SECRET}: parcels at half the price.`, attachments: [{ name: 'offer.txt', bytes: `The terms of ${SECRET} hold for all parcels.` }] }), folder, 'message/rfc822')).id
  kept.recording = (await p.upload(pia, area, `${SECRET} meeting.mp4`, `recording ${'~'.repeat(3000)}`, undefined, 'video/mp4', { recordingAgreed: true })).id
  kept.copy = (await ok('pia', 'POST', p.of(p.project.id, '/private-area/copies'), { fileId: open.file.id })).file.id
  await runAll()

  // on the page: words with herself, a suggestion, a version, and a text that is written again
  const threads = p.org(`/documents/${keptNote.documentId}/comment-threads`)
  await ok('pia', 'POST', threads, { anchor: { type: 'document' }, body: `Is ${SECRET} too early?` })
  const mentioned = await call('pia', 'POST', threads, { anchor: { type: 'document' }, body: `@[Eddie](user:${eddie.userId}) look at ${SECRET}` })
  expect([mentioned.status, mentioned.body.error?.code]).toEqual([422, 'mention_not_member'])
  await ok('pia', 'POST', p.org(`/documents/${keptNote.documentId}/suggestions`), { kind: 'insert', anchor: { quote: { exact: 'by ship', prefix: '', suffix: '' } }, text: ', slowly' })
  await ok('pia', 'POST', p.org(`/documents/${keptNote.documentId}/versions`), { name: `${SECRET} one` })
  await p.write(second.documentId, `# More\n\n${SECRET} again, with parcels.\n`, pia)

  // on the files: everything that is noted on one, and told to people about one in the project
  const denied = await call('pia', 'PUT', ofFile(kept.sameName, '/owner'), { owner: { userId: eddie.userId } })
  expect([denied.status, denied.body.error?.code]).toEqual([400, 'validation_failed'])
  await ok('pia', 'PUT', ofFile(kept.sameName, '/owner'), { owner: { userId: pia.userId } })
  await ok('pia', 'PUT', ofFile(kept.sameName, '/validity'), { validity: { from: null, to: '2020-01-31' } })
  await ok('pia', 'PUT', ofFile(kept.sameName, '/trust'), { level: 'conversation' })
  await ok('pia', 'PUT', ofFile(kept.sameText, '/withdrawal'), { withdrawn: { reason: 'archived' } })
  await ok('pia', 'PATCH', ofFile(kept.copy), { name: `${SECRET} copy.md` })
  await call('pia', 'POST', ofFile(kept.mail, '/personal-data'), { decision: 'keep', reason: 'needed_for_work', version: 1 })
  await runAll()

  // what is of the project cannot rest on what nobody else can open
  const link = await call('pia', 'POST', p.org(`/work-items/${open.item}/knowledge-links`), { fileId: kept.sameName })
  expect([link.status, link.body.error?.code]).toEqual([400, 'validation_failed'])
  const linked = await call('pia', 'POST', p.org(`/documents/${open.feature}/knowledge-links`), { fileId: kept.note })
  expect([linked.status, linked.body.error?.code]).toEqual([400, 'validation_failed'])
}

describe('while a colleague keeps one of everything for themselves', () => {
  test('nobody else hears, sees or counts anything of it', async () => {
    // the home page tells what somebody looked at before: that stays the same from the second time on
    await lookEverywhere()
    const tools = Object.fromEntries(await Promise.all((['owner', 'eddie'] as const).map(async (who) => [who, await toolsOf(p.P[who])] as const)))
    const [first, again] = [await lookEverywhere(), await lookEverywhere()]
    for (const who of LOOKING) expect({ who, moving: differences(first[who]!, again[who]!) }).toEqual({ who, moving: [] })
    const [told, sent] = [await notices(), await emails()]
    const streams = await Promise.all(LOOKING.map((who) => listen(who)))

    await keepEverything()

    // it is all there, for her
    const list = (await ok('pia', 'GET', p.of(area, '/knowledge'))).items as Array<{ id: string; status: string }>
    expect(list.map((f) => f.id).sort()).toEqual(expect.arrayContaining(Object.values(kept).sort()))
    expect((await call('pia', 'GET', p.org(`/knowledge/${kept.recording}/text`))).text).toContain('the parcels wait')

    const after = await lookEverywhere()
    const asked = lookable()
    for (const who of LOOKING) {
      expect({ who, changed: differences(first[who]!, after[who]!) }).toEqual({ who, changed: [] })
      expect({ who, told: [...after[who]!].filter(([, text]) => text.includes(SECRET)).map(([id]) => id) }).toEqual({ who, told: [] })
    }
    const answered = asked.filter(({ id }) => after.owner!.get(id)!.startsWith('200'))
    console.info(`private areas: ${asked.length} questions, ${answered.length} answered to the Owner; others: ${asked.filter((a) => !answered.includes(a)).map((a) => `${a.id} ${after.owner!.get(a.id)!.slice(0, 3)}`).join(', ')}`)
    expect(answered.length).toBeGreaterThanOrEqual(200)

    for (const who of ['owner', 'eddie'] as const) {
      const now = await toolsOf(p.P[who])
      expect({ who, changed: differences(tools[who]!, now) }).toEqual({ who, changed: [] })
      if (who === 'owner') console.info(`private areas: ${now.size} questions to tools: ${[...now.keys()].join(', ')}`)
      expect(now.size).toBeGreaterThanOrEqual(20)
    }

    // no notice, no email, and not a sound in the pages that are open
    expect((await notices()).slice(told.length).filter((n) => n.userId !== p.P.pia.userId || n.payload.includes(SECRET))).toEqual([])
    expect((await emails()).slice(sent.length)).toEqual([])
    const before = streams.map((s) => s.text())
    await ok('lead', 'PATCH', p.org(`/knowledge/${open.twin.id}`), { language: 'en' })
    await ok('lead', 'POST', p.org(`/documents/${open.note.documentId}/comment-threads`), { anchor: { type: 'document' }, body: 'Or by ship?' })
    await p.until(() => streams.every((s, i) => s.text().length > before[i]!.length), 'the event of a comment for everybody')
    for (const [i, s] of streams.entries()) {
      expect({ who: LOOKING[i], heard: before[i]!.split('\n').filter((line) => line.startsWith('data:')) }).toEqual({ who: LOOKING[i]!, heard: [] })
      await s.close()
    }
  })
  test('a name that is taken there is free for everybody else', async () => {
    const note = await call('owner', 'POST', p.of(p.project.id, '/knowledge/notes'), { name: `${SECRET} idea.md`, markdown: '# Mine\n' })
    expect([note.status, note.body.error]).toEqual([201, undefined])
    const folder = await call('owner', 'POST', p.of(p.project.id, '/knowledge-folders'), { name: `${SECRET} plans` })
    expect([folder.status, folder.body.error]).toEqual([201, undefined])
    // hers has kept its name
    expect((await ok('pia', 'GET', p.org(`/knowledge/${kept.note}`))).file.name).toBe(`${SECRET} idea.md`)
    await ok('owner', 'DELETE', p.org(`/knowledge/${note.body.file.id}`))
    await ok('owner', 'DELETE', p.org(`/knowledge-folders/${folder.body.folder.id}`))
  })

  test('a copy of the project has nothing of it, whoever makes the copy', async () => {
    for (const [who, key] of [['lead', 'COPA'], ['pia', 'COPB']] as const) {
      const made = await ok(who, 'POST', p.of(p.project.id, '/copy'), { name: `Shop of ${who}`, key, visibility: 'private', parts: PROJECT_COPY_PARTS })
      const rows = (await p.w.t.admin`
        select 'document' as kind, d.title || ' ' || d.markdown as text from spec_documents d where d.project_id = ${made.project.id}
        union all select 'file', f.name from knowledge_files f where f.project_id = ${made.project.id}
        union all select 'folder', f.name from knowledge_folders f where f.project_id = ${made.project.id}
        union all select 'area', a.name from spec_projects a where a.private_of = ${made.project.id}`) as Array<{ kind: string; text: string }>
      expect({ who, documents: rows.some((r) => r.kind === 'document'), told: rows.filter((r) => r.kind === 'area' || r.text.includes(SECRET)) }).toEqual({ who, documents: true, told: [] })
    }
  })

  test('who deletes a file for legal reasons is not told that somebody keeps its words', async () => {
    // two of hers say the same as the file: a copy of it, and one that she has from somewhere else
    const path = p.org(`/knowledge/${open.file.id}/legal-deletion`)
    expect((await ok('owner', 'GET', path)).copies).toBe(0)
    const begun = await p.app.call(p.P.owner, 'POST', path, undefined, { 'idempotency-key': crypto.randomUUID() })
    expect(begun.body.removals).toHaveLength(1)
    const done = await createRemovalHandler({ objects: p.w.deps.objects })({}, context())
    expect(done.files).toBe(1)
    const report = await ok('owner', 'GET', p.org(`/knowledge-removals/${begun.body.removals[0].id}`))
    // the other file of the project says nearly the same
    expect(report.places.map((place: { kind: string; objectId: string }) => [place.kind, place.objectId])).toEqual([['knowledge_file', open.twin.id]])
    expect(JSON.stringify(report)).not.toContain(SECRET)
    const listed = (await ok('owner', 'GET', p.org('/knowledge-removals'))).items as Array<Record<string, unknown>>
    expect(listed.map((r) => ({ ...r, id: 1 }))).toEqual([{ ...report.removal, id: 1 }])
    // hers are hers
    for (const id of [kept.sameText, kept.copy]) expect((await call('pia', 'GET', p.org(`/knowledge/${id}/text`))).text).toContain('The parcels arrive on Monday')
    // and she learns that the file is gone as everybody does
    expect((await call('pia', 'GET', p.org(`/knowledge/${open.file.id}`))).status).toBe(404)
  })
})
