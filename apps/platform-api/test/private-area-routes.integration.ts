/**
 * KNW-3: every route of an organisation, called by its Owner while a colleague keeps something for themselves in every project they ask
 * about (docs/specs/private-area.md). The requests are those of the isolation fixtures, so a new route needs nothing here.
 *
 * - Its own request: no answer holds a word, a name or an id of what the colleague keeps.
 * - The same request with an id of theirs in the place of each id it has (a project, a document, a file, a folder, a comment, a version, a
 *   suggestion, a stored object): the answer is the one for an id that nobody has, and nothing of theirs changes.
 *
 * `AREA_ONLY=<pattern>` walks only the routes whose id matches.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { ROUTES, type AnyRouteDef, type RouteId } from '@nexgile/platform-client'
import { ensurePrivateArea } from '../src/specs/private-areas/store.ts'
import { requestFor } from './helpers/isolation.ts'
import { unreachableGitHubConfig } from './helpers/github.ts'
import { addKnowledgeFile } from './helpers/knowledge-file.ts'
import { addMember, orgsWorld, twoOrgs, uniqueEmail, type Answer, type OrgsWorld, type Person, type TwoOrgContext } from './helpers/two-orgs.ts'
import { ISOLATION_FIXTURES, type FixtureRequest, type IsolationFixture } from './isolation-fixtures.ts'

const SECRET = 'Zarquon'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Where the ids of a request can come from, and what stands for each. */
const TABLES = ['spec_projects', 'spec_documents', 'knowledge_files', 'knowledge_folders', 'spec_comment_threads', 'spec_comments', 'spec_document_versions', 'spec_suggestions', 'objects'] as const
type Table = (typeof TABLES)[number]

let w: OrgsWorld
let ctx: TwoOrgContext
let pia: Person
/** What she keeps, an id of each table: a page with everything on it, and a file. */
let page: Partial<Record<Table, string>>
let file: Partial<Record<Table, string>>
/** Every id of hers in every project. */
const hers = new Set<string>()

/** Her area in the project, with a folder and a file of which everything is called {@link SECRET}; once for each project. */
async function keepIn(projectId: string): Promise<{ area: string; folder: string; file: string } | null> {
  const [project] = (await w.t.admin`select kind, archived_at is null as live from spec_projects where id = ${projectId} and org_id = ${ctx.orgA.id}`) as Array<{ kind: string; live: boolean }>
  if (project?.kind !== 'project' || !project.live) return null
  const { id: area } = await w.t.db.withOrg(ctx.orgA.id, (tx) => ensurePrivateArea(tx, { projectId, userId: pia.userId, now: new Date(w.clock.now) }), { userId: pia.userId })
  if (hers.has(area)) return null
  const folder = crypto.randomUUID()
  await w.t.admin`insert into knowledge_folders (id, org_id, project_id, name, created_by) values (${folder}, ${ctx.orgA.id}, ${area}, ${`${SECRET} folder`}, ${pia.userId})`
  const id = await addKnowledgeFile(w.t.admin, { orgId: ctx.orgA.id, projectId: area, name: `${SECRET} offer.md`, createdBy: pia.userId, chunks: [{ path: [`${SECRET} prices`], text: `${SECRET} says that a delivery to the customer is free of charge.` }] })
  await w.t.admin`update knowledge_files set folder_id = ${folder} where id = ${id}`
  const [object] = (await w.t.admin`select id from objects where owner_ref = ${`knowledge_file:${id}`}`) as [{ id: string }]
  for (const one of [area, folder, id, object.id]) hers.add(one)
  return { area, folder, file: id }
}

beforeAll(async () => {
  w = await orgsWorld({ config: { github: unreachableGitHubConfig(), operatorToken: 'private-operator-token', rateLimitFactor: 1000 } })
  ctx = await twoOrgs(w, 'prv')
  pia = await w.signIn(uniqueEmail('pia'))
  await addMember(w, ctx.orgA.id, pia, 'editor')
  const at = (path: string) => `/api/v1/orgs/${ctx.orgA.id}${path}`
  const ok = (res: Answer, status = 201) => {
    if (res.status !== status) throw new Error(`answered ${res.status}: ${res.text}`)
    return res.body
  }
  const project = ok(await w.call(ctx.members.A.owner, 'POST', at('/spec-projects'), { name: 'Shop', key: 'PRVS', visibility: 'organisation', description: '' }))
  const projectId = (project.project ?? project).id as string
  ok(await w.call(ctx.members.A.owner, 'PUT', at(`/spec-projects/${projectId}/members/${pia.userId}`), { role: 'editor' }), 200)
  const kept = (await keepIn(projectId))!
  const [object] = (await w.t.admin`select id from objects where owner_ref = ${`knowledge_file:${kept.file}`}`) as [{ id: string }]
  file = { knowledge_files: kept.file, objects: object.id }
  const note = ok(await w.call(pia, 'POST', at(`/spec-projects/${kept.area}/knowledge/notes`), { name: `${SECRET} idea.md`, markdown: `# ${SECRET}\n\n${SECRET} has an idea.\n`, folderId: kept.folder })).file as { id: string; documentId: string }
  const thread = ok(await w.call(pia, 'POST', at(`/documents/${note.documentId}/comment-threads`), { anchor: { type: 'document' }, body: `${SECRET} remarks` })) as { thread?: { id: string }; id?: string }
  const threadId = (thread.thread?.id ?? thread.id)!
  const [comment] = (await w.t.admin`select id from spec_comments where thread_id = ${threadId}`) as [{ id: string }]
  const versionId = crypto.randomUUID()
  await w.t.admin`
    insert into spec_document_versions (id, org_id, project_id, document_id, name, revision, kind, markdown, markdown_sha256, created_by)
    select ${versionId}, org_id, project_id, id, ${`${SECRET} version`}, revision, 'named', markdown, ${'0'.repeat(64)}, ${pia.userId} from spec_documents where id = ${note.documentId}`
  const suggestionId = crypto.randomUUID()
  await w.t.admin`
    insert into spec_suggestions (id, org_id, project_id, document_id, source, source_key, kind, anchor, before_text, after_text, note, author_user_id)
    select ${suggestionId}, org_id, project_id, id, 'person', ${suggestionId}, 'replace', '{}'::jsonb, ${SECRET}, ${`${SECRET} two`}, ${SECRET}, ${pia.userId} from spec_documents where id = ${note.documentId}`
  page = { spec_projects: kept.area, spec_documents: note.documentId, knowledge_files: note.id, knowledge_folders: kept.folder, spec_comment_threads: threadId, spec_comments: comment.id, spec_document_versions: versionId, spec_suggestions: suggestionId }
  for (const id of Object.values(page)) hers.add(id)
}, 120_000)
afterAll(() => w?.close())

/** Everything of the page, the file and their area, as it stands. */
async function state(): Promise<string> {
  const [row] = (await w.t.admin`
    select md5(coalesce(string_agg(t, '' order by t), '')) as md5 from (
      select to_jsonb(p)::text as t from spec_projects p where p.id = ${page.spec_projects!}
      union all select to_jsonb(d)::text from spec_documents d where d.project_id = ${page.spec_projects!}
      union all select to_jsonb(f)::text from knowledge_files f where f.project_id = ${page.spec_projects!}
      union all select to_jsonb(f)::text from knowledge_folders f where f.project_id = ${page.spec_projects!}
      union all select to_jsonb(c)::text from spec_comment_threads c where c.project_id = ${page.spec_projects!}
      union all select to_jsonb(c)::text from spec_comments c where c.thread_id = ${page.spec_comment_threads!}
      union all select to_jsonb(v)::text from spec_document_versions v where v.document_id = ${page.spec_documents!}
      union all select to_jsonb(s)::text from spec_suggestions s where s.document_id = ${page.spec_documents!}
      union all select to_jsonb(o)::text from objects o where o.id = ${file.objects!}) x`) as [{ md5: string }]
  return row.md5
}

/** The table each uuid of the request is from. */
async function tablesOf(ids: readonly string[]): Promise<Map<string, Table>> {
  const out = new Map<string, Table>()
  if (ids.length === 0) return out
  for (const t of TABLES) for (const { id } of (await w.t.admin.unsafe(`select id::text as id from ${t} where id = any('{${ids.join(',')}}'::uuid[])`)) as Array<{ id: string }>) out.set(id, t)
  return out
}

const uuidsIn = (value: unknown): string[] =>
  typeof value === 'string' ? (UUID.test(value) ? [value.toLowerCase()] : []) : value && typeof value === 'object' ? Object.values(value).flatMap(uuidsIn) : []
const replaced = <T>(value: T, from: string, to: string): T =>
  (typeof value === 'string' ? (value.toLowerCase() === from ? to : value) : Array.isArray(value) ? value.map((v) => replaced(v, from, to)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, replaced(v, from, to)])) : value) as T

/** What an answer says, without the id of the request and what it was asked for itself. */
const saying = (answer: Answer, id: string) => `${answer.status} ${answer.text.replace(/"requestId":"[^"]*"/g, '').replaceAll(new RegExp(id, 'gi'), 'ID')}`
const bodyOf = (body: unknown) => (body === undefined || typeof body === 'string' || body instanceof Uint8Array || body instanceof FormData ? undefined : body)

/** The organisation's audit log says who did what, by ids alone (docs/specs/private-area.md#what-the-numbers-say). */
const NAMES_IDS: ReadonlySet<string> = new Set<RouteId>(['audit.list', 'audit.export'] as RouteId[])

/** Its own request would change or end the organisation, or the Owner's place in it, for all routes after it. */
const isOfTheOrg = (id: string, route: AnyRouteDef) => route.method !== 'GET' && /^(orgs|sso|scim|guests)\./.test(id)

test('no route tells the Owner of the organisation of what somebody keeps for themselves, nor takes an id of it', async () => {
  const only = process.env.AREA_ONLY ? new RegExp(process.env.AREA_ONLY) : null
  const fixtures = ISOLATION_FIXTURES as Record<string, IsolationFixture>
  const owner = ctx.members.A.owner
  const problems: string[] = []
  /** The routes that show her what the Owner does not get. */
  const opens = new Set<string>()
  let last = 'nothing'
  const [started, count] = [performance.now(), { routes: 0, withTheirs: 0 }]
  for (const [id, route] of Object.entries(ROUTES) as Array<[string, AnyRouteDef]>) {
    const fixture = fixtures[id]
    if (route.scope !== 'org' || (only && !only.test(id)) || typeof fixture?.setup !== 'function') continue
    const { input } = await fixture.setup(ctx).catch((err: unknown) => {
      throw new Error(`the fixture of ${id} failed, after ${last}`, { cause: err })
    })
    last = id
    count.routes++
    const ask = async (req: FixtureRequest) => {
      const { method, path, body } = requestFor(route, req)
      return w.call(owner, method, path, body)
    }
    const request: FixtureRequest = { ...input }
    const from = await tablesOf([...new Set([...uuidsIn(input.params), ...uuidsIn(input.query), ...uuidsIn(bodyOf(input.body))])])
    const before = await state()
    for (const [uuid, table] of from) {
      if (uuid === ctx.orgA.id) continue
      for (const theirs of new Set([page[table], file[table]])) {
        if (!theirs) continue
        const nobodys = crypto.randomUUID()
        const [real, none] = [saying(await ask(replaced(request, uuid, theirs)), theirs), saying(await ask(replaced(request, uuid, nobodys)), nobodys)]
        count.withTheirs++
        const at = `${id} with a private row of ${table}`
        if (real !== none) problems.push(`${at}: ${real.slice(0, 200)} — for an id that nobody has: ${none.slice(0, 200)}`)
        if (real.includes(SECRET)) problems.push(`${at} tells a word of it`)
        // she reads it there herself: the request does ask for what she keeps
        if (route.method === 'GET') {
          const { method, path, body } = requestFor(route, replaced(request, uuid, theirs))
          if ((await w.call(pia, method, path, body)).text.includes(SECRET)) opens.add(id)
        }
      }
    }
    if (from.size > 0 && (await state()) !== before) problems.push(`${id} changed something of it`)

    if (isOfTheOrg(id, route)) continue
    for (const [uuid, table] of from) if (table === 'spec_projects') await keepIn(uuid)
    const said = await ask(request)
    const text = `${said.text}\n${said.headers.get('location') ?? ''}`
    if (text.includes(SECRET)) problems.push(`${id} tells a word of it: ${text.slice(Math.max(0, text.indexOf(SECRET) - 120), text.indexOf(SECRET) + 60)}`)
    if (!NAMES_IDS.has(id)) for (const uuid of uuidsIn(tryJson(said.text))) if (hers.has(uuid)) problems.push(`${id} tells the id ${uuid} of it`)
  }
  console.info(`private areas: ${count.routes} routes, ${count.withTheirs} requests with an id of theirs, ${hers.size} ids; ${opens.size} routes show it to its person: ${[...opens].join(' ')}; ${Math.round(performance.now() - started)} ms`)
  expect(problems).toEqual([])
  if (!only) expect(opens.size).toBeGreaterThanOrEqual(14)
}, Math.max(300_000, Object.keys(ROUTES).length * 1_000))

function tryJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
