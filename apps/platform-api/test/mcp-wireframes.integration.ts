/**
 * UX-1 on PostgreSQL: `propose_wireframe`, the chat agent's clickable wireframe of a requirement, through the Specs MCP
 * server with HND-06's real turn tokens, SPC-17's attachments (migration 0142's wireframe columns), SPC-15's block
 * suggestions on SPC-04's co-editing service, and the prototype's `…/html` route.
 *
 * Covered: the first version (a ready HTML attachment of the document, a pending suggestion of the person with source
 * `agent` that puts the embed after the quoted block, the document unchanged until a person accepts it, then the embed
 * after the criteria); a change in the same chat (the next version of the same wireframe replacing the embed, accepted
 * into the document, the earlier versions kept and listed by `…/html`, newest first); a change while the earlier embed
 * still waits (`needs_person`), after it was rejected (`anchor_not_found` without a quote, after the quote with one);
 * rights (a Commenter's, a Viewer's and a view-only organisation member's turn, another project of the chat's
 * organisation, another organisation's document, a token without a turn, an ended answer); the kill switch
 * `specs.agent_wireframes` (and `specs.agent_writes`); the page's checks (the network, a credential, over 1 MB, not
 * HTML) and the label's; 20 versions a wireframe and 200 files a document; the quote not found or found twice; an
 * unknown wireframe; a `requestId` retried; and that a refused call stores no attachment and no file. Nothing of a page
 * reaches a log line. The skill and its rubric are tested in test/skill-harness/builtin-skills.test.ts, the embed in the
 * browser in apps/web/e2e/specs/specs-agent-wireframe.e2e.ts.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { WIREFRAME_LIMITS } from '@nexgile/platform-client'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { applyServerChange, readLiveDocument, startCollab, type CollabService } from '../src/specs/collab/index.ts'
import { createSpecsFixture, type SpecsFixture } from '../src/specs/__tests__/fixtures.ts'
import { createProject, createSpec, putMember } from '../src/specs/store.ts'
import { decideSuggestion, suggestionsEnv } from '../src/specs/suggestions.ts'
import { addMember, BASE, orgsWorld, type OrgsWorld, type Person, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(30_000)

const REQUIREMENTS = `# Requirements Document: Sign-in

## Introduction

A member signs in with the email address and password they joined with.

## Requirements

### Requirement 1: Sign in with email and password

**User Story:** As a member, I want to sign in with my email address and password, so that I can see the books my neighbours lend.

#### Acceptance Criteria

1. WHEN a member opens the sign-in page THEN the site SHALL show an empty form with an Email field, a Password field and a Sign in button, with the Sign in button turned off until both fields hold text.
2. WHEN a member presses Sign in with an email address and password that do not match a member THEN the site SHALL keep the email address in its field, empty the Password field and show "The email or password is wrong." above the form.
3. WHEN a member presses Sign in with the email address and password of a member THEN the site SHALL show the home page with "Welcome back, <first name>" at its top.

### Requirement 2: Reset a forgotten password

**User Story:** As a member who forgot their password, I want a link by email, so that I can set a new one.

#### Acceptance Criteria

1. WHEN a member presses "Forgot your password?" on the sign-in page and enters their email address THEN the site SHALL send them a link to set a new password, valid for one hour.
`
/** The last criterion of Requirement 1: the embed goes after the list that holds it. */
const LAST_CRITERION = 'at its top'
const run = Date.now().toString(36)
/** A marker in every page this file proposes: never in a log line. */
const PAGE_MARKER = `wireframe-page-${run}`

/** A self-contained page with the three states of Requirement 1 and a button whose words a change sets. */
function signInPage(button = 'Sign in', extra = ''): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Sign in</title>
<style>body{font-family:system-ui;margin:1rem}.state{display:none}.state.on{display:block}button[disabled]{opacity:.5}</style></head>
<body data-marker="${PAGE_MARKER}">
<main>
<section class="state on" id="empty" aria-label="Empty form"><h1>Sign in</h1>
<label>Email <input id="email"></label><label>Password <input id="password" type="password"></label>
<button id="go" disabled>${button}</button></section>
<section class="state" id="wrong" aria-label="Wrong password"><p role="alert">The email or password is wrong.</p></section>
<section class="state" id="home" aria-label="Signed in"><h1>Welcome back, Ada</h1></section>
</main>
<script>
const email = document.getElementById('email'), password = document.getElementById('password'), go = document.getElementById('go')
const check = () => { go.disabled = !(email.value && password.value) }
email.oninput = check; password.oninput = check
go.onclick = () => { for (const s of document.querySelectorAll('.state')) s.classList.remove('on'); document.getElementById(password.value === 'right' ? 'home' : 'wrong').classList.add('on') }
</script>${extra}
</body></html>
`
}

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}

let w: OrgsWorld
let f: SpecsFixture
let collab: CollabService
let app: WorldApp
const flagRows = staticFlagSource()
let flags: FlagService
let A = ''
let requirementsId = ''
/** A person of the project who reads prototypes through the route (a session, not a turn). */
let reader: Person
/** An organisation member without a role on the project, and a person of organisation B. */
let stranger: Person
let globex: Person
/** Another project of organisation A that the editor edits, and a project of organisation B the editor edits too. */
const other = { projectId: '', documentId: '' }
const inB = { projectId: '', documentId: '' }

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  collab = await startCollab({ db: w.t.db, config: w.config.specsCollab, logger: w.deps.logger, authenticator: w.deps.authenticator, audit: w.deps.auditSink, now: () => w.clock.now })
  f = await createSpecsFixture(w.t.db)
  A = f.orgA.id
  await ensureInternalAgentClient(w.t.db)
  requirementsId = f.documents.find((d) => d.kind === 'requirements')!.id
  await setRequirements(requirementsId)

  reader = await w.signIn(`ux1-reader-${run}@a.test`)
  await addMember(w, A, reader, 'editor')
  await f.inA((tx) => putMember(tx, f.ctx, f.people.owner, f.project.id, reader.userId, 'viewer'), f.people.owner.userId)
  stranger = await w.signIn(`ux1-stranger-${run}@a.test`)
  await addMember(w, A, stranger, 'editor')
  globex = await w.signIn(`ux1-globex-${run}@b.test`)
  await addMember(w, f.orgB.id, globex, 'owner')

  await f.inA(async (tx) => {
    const p = await createProject(tx, f.ctx, f.people.owner, { name: 'Other project', key: 'UXB', description: 'UX-1', visibility: 'private' })
    other.projectId = p.id
    await putMember(tx, f.ctx, f.people.owner, p.id, f.people.editor.userId, 'editor')
    const made = await createSpec(tx, f.ctx, f.people.owner, p.id, { name: 'Other sign-in', type: 'feature', markdown: { requirements: REQUIREMENTS } })
    other.documentId = made.documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.owner.userId)

  await w.t.admin`insert into memberships (org_id, user_id, role) values (${f.orgB.id}, ${f.people.editor.userId}, 'editor')`
  await f.inB(async (tx) => {
    const p = await createProject(tx, f.ctx, f.people.outsider, { name: 'Globex project', key: 'UXG', description: 'UX-1', visibility: 'private' })
    inB.projectId = p.id
    await putMember(tx, f.ctx, f.people.outsider, p.id, f.people.editor.userId, 'editor')
    const made = await createSpec(tx, f.ctx, f.people.outsider, p.id, { name: 'Globex sign-in', type: 'feature', markdown: { requirements: REQUIREMENTS } })
    inB.documentId = made.documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.outsider.userId)
}, 120_000)

afterAll(async () => {
  const logs = w?.lines.join('\n') ?? ''
  await collab?.close()
  await flags?.stop()
  await w?.close()
  // no page, and no token of a turn, in a log line
  expect(logs.includes(PAGE_MARKER)).toBe(false)
  expect(tokens.filter((t) => logs.includes(t))).toEqual([])
})

// ── helpers ─────────────────────────────────────────────────────────────────

const tokens: string[] = []

async function setRequirements(documentId: string, markdown = REQUIREMENTS): Promise<void> {
  await applyServerChange(A, documentId, { kind: 'api', actorUserId: f.people.owner.userId, ref: 'ux-1-test' }, ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'ux-1-test'))
}

/** A spec of its own in the fixture's project, with the sign-in requirements: each test that changes a document uses one. */
async function freshDocument(name: string): Promise<string> {
  const id = await f.inA(async (tx) => {
    const made = await createSpec(tx, f.ctx, f.people.owner, f.project.id, { name: `${name} ${Bun.randomUUIDv7().slice(-6)}`, type: 'feature' })
    return made.documents.find((d) => d.kind === 'requirements')!.id
  }, f.people.owner.userId)
  await setRequirements(id)
  return id
}

interface Turn {
  chatId: string
  messageId: string
  token: string
}

/** A chat of `who` in `projectId` with an answer streaming, its token, and its project's skills held as read (SSK-2.2). */
async function turnOf(who: { userId: string }, opts: { projectId?: string; scopes?: string[] } = {}): Promise<Turn> {
  const projectId = opts.projectId ?? f.project.id
  const chatId = Bun.randomUUIDv7()
  const messageId = Bun.randomUUIDv7()
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: opts.scopes ?? ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  tokens.push(issued.accessToken)
  await w.t.admin`
    update spec_agent_chat_messages set skill_reads = (
      select coalesce(jsonb_object_agg(d.id, d.revision), '{}'::jsonb) from spec_documents d
      where d.project_id = ${projectId} and d.kind = 'skill' and d.deleted_at is null)
    where id = ${messageId}`
  return { chatId, messageId, token: issued.accessToken }
}

async function connect(token: string): Promise<Client> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
      fetch: (url, init) => app.fetch(String(url), init),
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  )
  return client
}

async function withTurn<T>(turn: Turn, fn: (c: Client) => Promise<T>): Promise<T> {
  const client = await connect(turn.token)
  try {
    return await fn(client)
  } finally {
    await client.close()
  }
}

const call = async (c: Client, args: Record<string, unknown>): Promise<ToolResult> => (await c.callTool({ name: 'propose_wireframe', arguments: args })) as ToolResult
const codeOf = (r: ToolResult): string | null => (r.isError ? (r.structuredContent as { code: string }).code : null)
const messageOf = (r: ToolResult): string => (r.isError ? (r.structuredContent as { message: string }).message : '')
const detailsOf = (r: ToolResult): Record<string, unknown> => (r.isError ? ((r.structuredContent as { details?: Record<string, unknown> }).details ?? {}) : {})

const firstArgs = (document: string, extra: Record<string, unknown> = {}) => ({
  document,
  quote: { exact: LAST_CRITERION },
  label: 'Sign-in page',
  html: signInPage(),
  note: 'A clickable sketch of the three states of Requirement 1',
  ...extra,
})

const changeArgs = (document: string, wireframe: string, extra: Record<string, unknown> = {}) => ({
  document,
  wireframe,
  label: 'Sign-in page',
  html: signInPage('Save'),
  note: 'The button says Save, as asked',
  ...extra,
})

/** The document's attachments and the organisation's live files: what a refused call must leave as it is. */
async function stored(documentId: string): Promise<{ attachments: number; objects: number; suggestions: number }> {
  const n = async (q: Promise<unknown>) => Number(((await q) as Array<{ n: number }>)[0]!.n)
  return {
    attachments: await n(w.t.admin`select count(*)::int as n from spec_attachments where document_id = ${documentId}`),
    objects: await n(w.t.admin`select count(*)::int as n from objects where org_id = ${A} and class = 'spec_attachment' and state <> 'deleting'`),
    suggestions: await n(w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${documentId}`),
  }
}

const live = async (documentId: string) => (await readLiveDocument(A, documentId, ({ doc, adapter, kind }) => adapter.toMarkdown(doc, kind)))!
const accept = (suggestionId: string) => decideSuggestion(suggestionsEnv(app.deps), { userId: f.people.owner.userId, source: 'person' }, A, suggestionId, 'accept')
const reject = (suggestionId: string) => decideSuggestion(suggestionsEnv(app.deps), { userId: f.people.owner.userId, source: 'person' }, A, suggestionId, 'reject')
const htmlOf = (who: Person | null, attachmentId: string, orgId = A) => app.call(who, 'GET', `/api/v1/orgs/${orgId}/attachments/${attachmentId}/html`)
const embedOf = (attachmentId: string) => new RegExp(`\\[Sign-in page\\]\\([^)]*/attachments/${attachmentId}\\)\\{embed\\}`)

async function setFlag(key: string, rules: Record<string, unknown> | null): Promise<void> {
  if (rules) flagRows.rows.set(key, rules)
  else flagRows.rows.delete(key)
  await flags.refresh()
}

// ── the first version, and a change ─────────────────────────────────────────

describe('a wireframe and its versions', () => {
  test('AC1: the first version is a ready HTML attachment of the document and a pending embed after the criteria; accepted, the embed is there and …/html answers the page as version 1', async () => {
    const turn = await turnOf(f.people.editor)
    const before = await live(requirementsId)
    const res = await withTurn(turn, (c) => call(c, firstArgs(requirementsId)))
    expect([codeOf(res), messageOf(res)]).toEqual([null, ''])
    const out = res.structuredContent
    expect(out.wireframe).toMatchObject({ version: 1, attachment: { url: expect.stringContaining(`/attachments/${out.wireframe.attachment.id}`) } })
    // the wireframe is the id of its first version's attachment
    expect(out.wireframe.id).toBe(out.wireframe.attachment.id)
    expect(out.suggestion).toMatchObject({ status: 'pending', url: expect.stringContaining(`/requirements?suggestion=${out.suggestion.id}`) })
    expect(res.content.map((x) => x.text ?? '').join('')).toContain('Proposed version 1 of the wireframe')

    const [row] = (await w.t.admin`
      select target_type as "targetType", target_id as "targetId", content_type as "contentType", status, name, size_bytes::int as size, created_by as "createdBy",
             wireframe_id as "wireframeId", wireframe_version as version, object_id is not null as "hasObject"
      from spec_attachments where id = ${out.wireframe.attachment.id}`) as Array<Record<string, unknown>>
    expect(row).toEqual({
      targetType: 'document',
      targetId: requirementsId,
      contentType: 'text/html',
      status: 'ready',
      name: 'sign-in-page.html',
      size: new TextEncoder().encode(signInPage()).length,
      createdBy: f.people.editor.userId,
      wireframeId: out.wireframe.id,
      version: 1,
      hasObject: true,
    })
    const [suggestion] = (await w.t.admin`select author_user_id as author, source, source_ref as ref, status, note from spec_suggestions where id = ${out.suggestion.id}`) as Array<Record<string, unknown>>
    expect(suggestion).toEqual({ author: f.people.editor.userId, source: 'agent', ref: { agentChatId: turn.chatId, agentChatMessageId: turn.messageId }, status: 'pending', note: 'A clickable sketch of the three states of Requirement 1' })
    // recorded as any file added to a document (SPC-03's activity), with no page in it
    const added = (await w.t.admin`select data from spec_activity where object_id = ${out.wireframe.attachment.id} and verb = 'specs.attachment.added'`) as Array<{ data: Record<string, unknown> }>
    expect(added).toHaveLength(1)
    expect(JSON.stringify(added[0]!.data)).not.toContain(PAGE_MARKER)

    // nothing changes until a person accepts it
    expect(await live(requirementsId)).toBe(before)
    await accept(out.suggestion.id)
    const after = await live(requirementsId)
    expect(after).toMatch(embedOf(out.wireframe.attachment.id))
    // beside the criteria: after the list of Requirement 1, before Requirement 2
    const at = after.search(embedOf(out.wireframe.attachment.id))
    expect(at).toBeGreaterThan(after.indexOf(LAST_CRITERION))
    expect(at).toBeLessThan(after.indexOf('### Requirement 2'))
    expect(after.replace(embedOf(out.wireframe.attachment.id), '').replace(/\n{3,}/g, '\n\n')).toBe(before)

    // the page as written, its three states, nothing it reaches; version 1 with nothing earlier
    const page = await htmlOf(reader, out.wireframe.attachment.id)
    expect(page.status).toBe(200)
    expect(page.body).toEqual({ id: out.wireframe.attachment.id, html: signInPage(), reaches: [], wireframe: { id: out.wireframe.id, version: 1, earlier: [] } })
    for (const state of ['Empty form', 'Wrong password', 'Signed in']) expect(page.body.html).toContain(`aria-label="${state}"`)
    // a member without a role on the project and another organisation's person: 404; signed out: 401
    expect((await htmlOf(stranger, out.wireframe.attachment.id)).status).toBe(404)
    expect((await htmlOf(globex, out.wireframe.attachment.id)).status).toBe(404)
    expect((await htmlOf(globex, out.wireframe.attachment.id, f.orgB.id)).status).toBe(404)
    expect((await htmlOf(null, out.wireframe.attachment.id)).status).toBe(401)
  })

  test('AC2: a change in the same chat is version 2 of the same wireframe replacing the embed; accepted, the embed shows it; version 1 is kept and listed; a third from version 2\'s id goes on counting', async () => {
    const doc = await freshDocument('Versions')
    const turn = await turnOf(f.people.editor)
    const v1 = await withTurn(turn, (c) => call(c, firstArgs(doc)))
    expect(codeOf(v1)).toBeNull()
    await accept(v1.structuredContent.suggestion.id)
    const first = v1.structuredContent.wireframe
    const v2 = await withTurn(turn, (c) => call(c, changeArgs(doc, first.attachment.id)))
    expect([codeOf(v2), messageOf(v2)]).toEqual([null, ''])
    expect(v2.structuredContent.wireframe).toMatchObject({ id: first.id, version: 2 })
    expect(v2.structuredContent.wireframe.attachment.id).not.toBe(first.attachment.id)
    const [row] = (await w.t.admin`select name, wireframe_id as "wireframeId", wireframe_version as version from spec_attachments where id = ${v2.structuredContent.wireframe.attachment.id}`) as Array<Record<string, unknown>>
    expect(row).toEqual({ name: 'sign-in-page-v2.html', wireframeId: first.id, version: 2 })
    // until it is accepted the document shows version 1
    expect(await live(doc)).toMatch(embedOf(first.attachment.id))
    await accept(v2.structuredContent.suggestion.id)
    const after = await live(doc)
    expect(after).toMatch(embedOf(v2.structuredContent.wireframe.attachment.id))
    expect(after).not.toMatch(embedOf(first.attachment.id))
    // one embed, in the same place
    expect(after.match(/\{embed\}/g)).toHaveLength(1)
    expect(after.search(embedOf(v2.structuredContent.wireframe.attachment.id))).toBeLessThan(after.indexOf('### Requirement 2'))

    // version 2's page says so and lists version 1; version 1 is still read, with nothing earlier
    const page2 = await htmlOf(reader, v2.structuredContent.wireframe.attachment.id)
    expect(page2.body.html).toContain('>Save</button>')
    expect(page2.body.wireframe).toEqual({ id: first.id, version: 2, earlier: [{ version: 1, attachmentId: first.attachment.id }] })
    const page1 = await htmlOf(reader, first.attachment.id)
    expect([page1.status, page1.body.wireframe]).toEqual([200, { id: first.id, version: 1, earlier: [] }])

    // a third version from version 2's id (any version names the wireframe), in a new chat of another editor of the project
    const v3 = await withTurn(await turnOf(f.people.admin), (c) => call(c, changeArgs(doc, v2.structuredContent.wireframe.attachment.id, { html: signInPage('Log in') })))
    expect([codeOf(v3), v3.structuredContent?.wireframe?.version]).toEqual([null, 3])
    await accept(v3.structuredContent.suggestion.id)
    const page3 = await htmlOf(reader, v3.structuredContent.wireframe.attachment.id)
    expect(page3.body.wireframe.earlier.map((e: { version: number }) => e.version)).toEqual([2, 1])
    // an earlier version deleted from the document's files is no longer listed
    await w.t.admin`update spec_attachments set deleted_at = now() where id = ${v2.structuredContent.wireframe.attachment.id}`
    expect((await htmlOf(reader, v3.structuredContent.wireframe.attachment.id)).body.wireframe.earlier).toEqual([{ version: 1, attachmentId: first.attachment.id }])
  })

  test('a change while the earlier embed still waits: needs_person, nothing stored; rejected, the embed is gone: without a quote anchor_not_found, with one a new embed after it', async () => {
    const doc = await freshDocument('Pending')
    const turn = await turnOf(f.people.editor)
    const v1 = await withTurn(turn, (c) => call(c, firstArgs(doc)))
    expect(codeOf(v1)).toBeNull()
    const id = v1.structuredContent.wireframe.attachment.id as string
    const before = await stored(doc)
    const waiting = await withTurn(turn, (c) => call(c, changeArgs(doc, id)))
    expect([codeOf(waiting), messageOf(waiting)]).toEqual(['needs_person', 'Version 1 of this wireframe still waits for the person to accept or reject its embed: ask them to decide on it, then propose the change.'])
    expect(await stored(doc)).toEqual(before)

    await reject(v1.structuredContent.suggestion.id)
    expect(await live(doc)).not.toContain('{embed}')
    const gone = await withTurn(turn, (c) => call(c, changeArgs(doc, id)))
    expect([codeOf(gone), messageOf(gone)]).toEqual(['anchor_not_found', 'The embed of this wireframe is no longer in the document: give quote, the text of the block the new version goes after.'])
    expect(await stored(doc)).toEqual({ ...before, suggestions: before.suggestions })
    const again = await withTurn(turn, (c) => call(c, changeArgs(doc, id, { quote: { exact: LAST_CRITERION } })))
    expect([codeOf(again), again.structuredContent?.wireframe?.version]).toEqual([null, 2])
    await accept(again.structuredContent.suggestion.id)
    expect(await live(doc)).toMatch(embedOf(again.structuredContent.wireframe.attachment.id))
  })

  test('a change while version 2 still waits to replace version 1: needs_person naming version 2; rejected, version 1 stays and the next change is version 3 replacing it', async () => {
    const doc = await freshDocument('Replace waits')
    const turn = await turnOf(f.people.editor)
    const v1 = await withTurn(turn, (c) => call(c, firstArgs(doc)))
    await accept(v1.structuredContent.suggestion.id)
    const first = v1.structuredContent.wireframe
    const v2 = await withTurn(turn, (c) => call(c, changeArgs(doc, first.attachment.id)))
    expect(codeOf(v2)).toBeNull()
    const before = await stored(doc)
    const held = await withTurn(turn, (c) => call(c, changeArgs(doc, first.attachment.id, { html: signInPage('Log in') })))
    expect([codeOf(held), messageOf(held)]).toEqual(['needs_person', 'Version 2 of this wireframe still waits for the person to accept or reject its embed: ask them to decide on it, then propose the change.'])
    expect(await stored(doc)).toEqual(before)
    await reject(v2.structuredContent.suggestion.id)
    // the document keeps version 1, the newest accepted
    expect(await live(doc)).toMatch(embedOf(first.attachment.id))
    const v3 = await withTurn(turn, (c) => call(c, changeArgs(doc, first.attachment.id, { html: signInPage('Log in') })))
    expect([codeOf(v3), v3.structuredContent?.wireframe?.version]).toEqual([null, 3])
    await accept(v3.structuredContent.suggestion.id)
    const after = await live(doc)
    expect(after).toMatch(embedOf(v3.structuredContent.wireframe.attachment.id))
    expect(after.match(/\{embed\}/g)).toHaveLength(1)
    // version 2, rejected, is still a version of the wireframe: …/html of version 3 lists it
    expect((await htmlOf(reader, v3.structuredContent.wireframe.attachment.id)).body.wireframe.earlier.map((e: { version: number }) => e.version)).toEqual([2, 1])
  })

  test('two changes at once (two tabs of the chat): one is version 2, the other is refused with version_conflict and leaves no file', async () => {
    const doc = await freshDocument('Parallel')
    const turn = await turnOf(f.people.editor)
    const v1 = await withTurn(turn, (c) => call(c, firstArgs(doc)))
    await accept(v1.structuredContent.suggestion.id)
    const id = v1.structuredContent.wireframe.attachment.id as string
    const before = await stored(doc)
    const [a, b] = await Promise.all([withTurn(turn, (c) => call(c, changeArgs(doc, id, { html: signInPage('Save') }))), withTurn(turn, (c) => call(c, changeArgs(doc, id, { html: signInPage('Keep') })))])
    const codes = [codeOf(a), codeOf(b)].sort((x, y) => String(x).localeCompare(String(y)))
    expect(codes).toEqual([null, 'version_conflict'].sort((x, y) => String(x).localeCompare(String(y))))
    const won = codeOf(a) === null ? a : b
    expect(won.structuredContent.wireframe.version).toBe(2)
    // one new version, its file and its suggestion; nothing of the refused one
    expect(await stored(doc)).toEqual({ attachments: before.attachments + 1, objects: before.objects + 1, suggestions: before.suggestions + 1 })
  })

  test("a requestId retried in the turn proposes once; the same requestId in the next turn is a new version's call", async () => {
    const doc = await freshDocument('Retry')
    const turn = await turnOf(f.people.editor)
    const args = firstArgs(doc, { requestId: 'wireframe-0001' })
    const [one, two] = await withTurn(turn, async (c) => [await call(c, args), await call(c, args)])
    expect(codeOf(one!)).toBeNull()
    expect(two!.structuredContent).toEqual(one!.structuredContent)
    expect((await stored(doc)).attachments).toBe(1)
    const other = await withTurn(await turnOf(f.people.editor), (c) => call(c, args))
    // a second embed of a new wireframe after the same block
    expect([codeOf(other), other.structuredContent?.wireframe?.version]).toEqual([null, 1])
    expect(other.structuredContent.wireframe.id).not.toBe(one!.structuredContent.wireframe.id)
  })
})

// ── who may, and where ──────────────────────────────────────────────────────

describe('rights', () => {
  test("a Commenter's, a Viewer's and a view-only member's turn are refused saying why; nothing is stored", async () => {
    const before = await stored(requirementsId)
    for (const who of [f.people.commenter, f.people.viewer, f.people.orgViewer]) {
      const res = await withTurn(await turnOf(who, { scopes: ['specs:read', 'specs:write'] }).catch(() => turnOf(who, { scopes: ['specs:read'] })), (c) => call(c, firstArgs(requirementsId)))
      expect(codeOf(res)).toBe('forbidden')
    }
    const commenter = await withTurn(await turnOf(f.people.commenter), (c) => call(c, firstArgs(requirementsId)))
    expect(messageOf(commenter)).toBe('Only people who may edit this document add a wireframe to it: describe the screens and their states in your answer instead.')
    expect(await stored(requirementsId)).toEqual(before)
  })

  test("another project of the chat's organisation and another organisation's document (the turn's token is its organisation's): refused; nothing is stored there", async () => {
    const turn = await turnOf(f.people.editor)
    const beforeOther = await stored(other.documentId)
    const elsewhere = await withTurn(turn, (c) => call(c, firstArgs(other.documentId)))
    expect([codeOf(elsewhere), messageOf(elsewhere)]).toEqual(['forbidden', 'You may change only the project of this chat.'])
    expect(await stored(other.documentId)).toEqual(beforeOther)
    for (const args of [firstArgs(inB.documentId), firstArgs(inB.documentId, { organisation: f.orgB.slug })]) {
      expect(codeOf(await withTurn(turn, (c) => call(c, args)))).toBe('forbidden')
    }
    const [n] = (await w.t.admin`select count(*)::int as n from spec_attachments where document_id = ${inB.documentId}`) as Array<{ n: number }>
    expect(n!.n).toBe(0)
  })

  test('a token without a turn neither lists nor calls it; an ended answer is refused', async () => {
    const turn = await turnOf(f.people.editor)
    await w.t.admin`update spec_agent_chat_messages set status = 'done', finished_at = now() where id = ${turn.messageId}`
    const ended = await withTurn(turn, (c) => call(c, firstArgs(requirementsId)))
    expect([codeOf(ended), messageOf(ended)]).toEqual(['forbidden', 'This answer has ended; nothing more can be changed from it.'])
    // a token of the person without a turn (the chat client's read token)
    const issued = await issueInternalAgentToken(w.t.db, { userId: f.people.editor.userId, orgId: A, projectId: f.project.id, scopes: ['specs:read'], ttlSeconds: 60, now: new Date(w.clock.now) })
    tokens.push(issued.accessToken)
    const c = await connect(issued.accessToken)
    try {
      expect((await c.listTools()).tools.map((t) => t.name)).not.toContain('propose_wireframe')
    } finally {
      await c.close()
    }
  })
})

// ── kill switches ───────────────────────────────────────────────────────────

describe('kill switches', () => {
  test('specs.agent_wireframes off: not listed, a call refused saying what to do, the other proposal tools stay; on again, it proposes', async () => {
    const doc = await freshDocument('Switch')
    const turn = await turnOf(f.people.editor)
    await setFlag('specs.agent_wireframes', { enabled: false })
    try {
      await withTurn(turn, async (c) => {
        const names = (await c.listTools()).tools.map((t) => t.name)
        expect(names).not.toContain('propose_wireframe')
        expect(names).toContain('suggest_spec_change')
        expect(names).toContain('propose_work_items')
      })
      // a client of its own for the call: the SDK checks a refusal against a listed tool's output schema
      const res = await withTurn(turn, (c) => call(c, firstArgs(doc)))
      expect([codeOf(res), messageOf(res)]).toEqual(['feature_disabled', 'Wireframes are turned off for now in this organisation: describe the screens and their states in your answer instead.'])
      expect((await stored(doc)).attachments).toBe(0)
    } finally {
      await setFlag('specs.agent_wireframes', null)
    }
    await withTurn(turn, async (c) => expect((await c.listTools()).tools.map((t) => t.name)).toContain('propose_wireframe'))
    expect(codeOf(await withTurn(turn, (c) => call(c, firstArgs(doc))))).toBeNull()
  })

  test('specs.agent_writes off: refused like every write of the agent', async () => {
    const doc = await freshDocument('Writes off')
    const turn = await turnOf(f.people.editor)
    await setFlag('specs.agent_writes', { enabled: false })
    try {
      const res = await withTurn(turn, (c) => call(c, firstArgs(doc)))
      expect(codeOf(res)).toBe('forbidden')
      expect((await stored(doc)).attachments).toBe(0)
    } finally {
      await setFlag('specs.agent_writes', null)
    }
  })
})

// ── the page, the label and the limits ──────────────────────────────────────

describe('what is refused before anything is stored', () => {
  test('AC3: a page that loads from or calls the network is refused naming what it reaches; a credential, over 1 MB and not HTML too', async () => {
    const doc = await freshDocument('Checks')
    const turn = await turnOf(f.people.editor)
    const before = await stored(doc)
    await withTurn(turn, async (c) => {
      const cases: Array<[string, string, unknown]> = [
        [signInPage('Sign in', '<script src="https://cdn.tailwindcss.com"></script>'), 'invalid_input', ['cdn.tailwindcss.com']],
        [signInPage('Sign in', '<img src="https://pics.example.com/logo.png" alt="">'), 'invalid_input', ['pics.example.com']],
        [signInPage('Sign in', "<script>fetch('/api/v1/me').then((r) => r.json())</script>"), 'invalid_input', ['fetch()']],
        [signInPage('Sign in', "<script>new WebSocket('wss://evil.test')</script>"), 'invalid_input', ['WebSocket()']],
        [signInPage('Sign in', `<script>const key = 'AKIA${'Q'.repeat(16)}'</script>`), 'secret_found', undefined],
        ['Just a description of the screen, no markup.', 'invalid_input', undefined],
        // under the 1,048,576 characters the input takes, over 1 MB of UTF-8
        [signInPage('Sign in', `<p>${'€'.repeat(400_000)}</p>`), 'too_large', undefined],
      ]
      for (const [html, code, reaches] of cases) {
        const res = await call(c, firstArgs(doc, { html }))
        expect({ code: codeOf(res), reaches: detailsOf(res).reaches }).toEqual({ code, reaches })
      }
      const network = await call(c, firstArgs(doc, { html: signInPage('Sign in', '<script src="https://cdn.tailwindcss.com"></script>') }))
      expect(messageOf(network)).toContain('put the CSS, the script and any picture inside the page')
      // the input's own limits: empty, over 1,048,576 characters, a label of control characters or over 200
      for (const extra of [{ html: '' }, { html: 'x'.repeat(WIREFRAME_LIMITS.htmlBytes + 1) }, { label: 'Sign\u0000in' }, { label: 'a'.repeat(201) }, { label: '   ' }, { quote: undefined }]) {
        expect(codeOf(await call(c, firstArgs(doc, extra)))).toBe('invalid_input')
      }
    })
    expect(await stored(doc)).toEqual(before)
  })

  test('the longest label in another script with emoji is kept; its file name keeps its letters', async () => {
    const doc = await freshDocument('Label')
    const label = `${'ログイン画面'.repeat(32)}🔐✅`.slice(0, WIREFRAME_LIMITS.labelChars)
    const res = await withTurn(await turnOf(f.people.editor), (c) => call(c, firstArgs(doc, { label })))
    expect(codeOf(res)).toBeNull()
    const [row] = (await w.t.admin`select name from spec_attachments where id = ${res.structuredContent.wireframe.attachment.id}`) as Array<{ name: string }>
    expect(row!.name.startsWith('ログイン画面')).toBe(true)
    expect(row!.name.endsWith('.html')).toBe(true)
    expect(row!.name.length).toBeLessThanOrEqual(200)
  })

  test('the quote not found, or found twice, is refused with no attachment and no file left behind', async () => {
    const doc = await freshDocument('Quotes')
    const before = await stored(doc)
    await withTurn(await turnOf(f.people.editor), async (c) => {
      const missing = await call(c, firstArgs(doc, { quote: { exact: 'not in the requirements' } }))
      expect(codeOf(missing)).toBe('anchor_not_found')
      const twice = await call(c, firstArgs(doc, { quote: { exact: 'THEN the site SHALL' } }))
      expect(codeOf(twice)).toBe('anchor_ambiguous')
      expect(Number(detailsOf(twice).count)).toBeGreaterThan(1)
      // with a prefix it is found once
      const once = await call(c, firstArgs(doc, { quote: { exact: 'THEN the site SHALL', prefix: 'with the email address and password of a member ' } }))
      expect(codeOf(once)).toBeNull()
    })
    expect(await stored(doc)).toEqual({ attachments: before.attachments + 1, objects: before.objects + 1, suggestions: before.suggestions + 1 })
  })

  test('an unknown wireframe, an attachment that is no wireframe and a wireframe of another document are not found', async () => {
    const doc = await freshDocument('Unknown')
    const elsewhere = await freshDocument('Elsewhere')
    const turn = await turnOf(f.people.editor)
    const theirs = await withTurn(turn, (c) => call(c, firstArgs(elsewhere)))
    expect(codeOf(theirs)).toBeNull()
    const plain = Bun.randomUUIDv7()
    await w.t.admin`
      insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
      values (${plain}, ${A}, ${f.project.id}, 'document', ${doc}, ${doc}, 'uploaded.html', 'text/html', 10, ${'a'.repeat(64)}, 'ready', ${f.people.owner.userId}, now())`
    await withTurn(turn, async (c) => {
      for (const id of [Bun.randomUUIDv7(), plain, theirs.structuredContent.wireframe.attachment.id, 'not-an-id']) {
        const res = await call(c, changeArgs(doc, id))
        expect([id, codeOf(res)]).toEqual([id, id === 'not-an-id' ? 'invalid_input' : 'not_found'])
      }
    })
  })

  test('20 versions a wireframe: the 21st is refused with limit_reached; 200 files a document: refused too', async () => {
    const doc = await freshDocument('Twenty')
    const turn = await turnOf(f.people.editor)
    const v1 = await withTurn(turn, (c) => call(c, firstArgs(doc)))
    expect(codeOf(v1)).toBeNull()
    const wf = v1.structuredContent.wireframe.id as string
    // versions 2 to 20 as rows (their files are not read here)
    for (let v = 2; v <= WIREFRAME_LIMITS.versions; v += 1) {
      await w.t.admin`
        insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at, wireframe_id, wireframe_version)
        values (${Bun.randomUUIDv7()}, ${A}, ${f.project.id}, 'document', ${doc}, ${doc}, ${`v${v}.html`}, 'text/html', 10, ${'b'.repeat(64)}, 'ready', ${f.people.owner.userId}, now(), ${wf}, ${v})`
    }
    const before = await stored(doc)
    const capped = await withTurn(turn, (c) => call(c, changeArgs(doc, wf)))
    expect([codeOf(capped), detailsOf(capped)]).toEqual(['limit_reached', { limit: 'wireframe_versions', max: 20 }])
    expect(await stored(doc)).toEqual(before)
    // the table refuses a 21st number, and a number taken twice
    await expect(w.t.admin`update spec_attachments set wireframe_version = 21 where wireframe_id = ${wf} and wireframe_version = 20`).rejects.toThrow(/spec_attachments_wireframe_check/)
    await expect(w.t.admin`update spec_attachments set wireframe_version = 2 where wireframe_id = ${wf} and wireframe_version = 3`).rejects.toThrow(/spec_attachments_wireframe_version/)
    await expect(w.t.admin`update spec_attachments set wireframe_version = null where wireframe_id = ${wf} and wireframe_version = 3`).rejects.toThrow(/spec_attachments_wireframe_check/)

    // a document with 200 files takes no wireframe
    const full = await freshDocument('Full')
    await w.t.admin`
      insert into spec_attachments (id, org_id, project_id, target_type, target_id, document_id, name, content_type, size_bytes, sha256, status, created_by, ready_at)
      select gen_random_uuid(), ${A}, ${f.project.id}, 'document', ${full}, ${full}, 'shot-' || g || '.png', 'image/png', 10, ${'c'.repeat(64)}, 'ready', ${f.people.owner.userId}, now()
      from generate_series(1, 200) g`
    const beforeFull = await stored(full)
    const res = await withTurn(turn, (c) => call(c, firstArgs(full)))
    expect([codeOf(res), detailsOf(res)]).toEqual(['limit_reached', { limit: 'images_per_document', max: 200 }])
    expect(await stored(full)).toEqual(beforeFull)
  })
})
