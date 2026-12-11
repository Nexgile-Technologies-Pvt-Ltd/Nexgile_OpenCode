/**
 * OPS-12 step 8: collaborative specs between two organisations.
 *
 * Runs now (SPC-01, SPC-02):
 * - a co-editing ticket for Acme's document, asked by Globex, answers as for a document that does not exist;
 * - Globex cannot join Acme's co-editing channel: a Globex ticket on Acme's organisation or document, Acme's ticket
 *   with Globex's session, or a foreign Origin, closes with 4401 before any message (SPC-02's socket upgrades first and
 *   closes, so a browser sees why); a Globex ticket on its own document opens (the positive control);
 * - a ticket opens one channel. SPC-02 checks the session cookie when there is one, so a ticket used with no cookie is
 *   a 60-second single-use bearer credential (it opens); Globex has no way to get one of Acme's.
 * - Acme's project event stream, asked by Globex, answers as for a project that does not exist.
 * - Suggestions (SPC-04): Globex's people, under Acme's organisation and their own, list, read, make, register and
 *   decide (accept, reject, withdraw, and the bulk decision on a document) on Acme's document and suggestion exactly as
 *   for ones that do not exist; Acme's suggestion stays pending.
 * - Globex's owner registering an id of Acme's suggestion on Globex's own document is answered as for an unused id (a
 *   suggestion of Globex's own; ids are unique per organisation since SPC-04's migration 0042, after this suite found
 *   the 409 `suggestion_id_taken` it answered before, reported on #446). The case still names that answer if it returns.
 *
 * - Comments (SPC-05): Globex's people, under Acme's organisation and their own, list, start, reply to, edit, delete,
 *   resolve, reopen and mark read Acme's thread and comment exactly as unknown ones, and no answer holds Acme's text;
 *   Acme's thread stays open with the same comments (it is kept between runs).
 * - Approvals (SPC-07): Globex's people, under Acme's organisation and their own, read Acme's spec's approvals, change
 *   its policy, approve, withdraw, finish and reopen a phase and request a review exactly as for an unknown spec (bodies
 *   the routes accept, so only the refusal answers); Acme's approvals, policy and workflow read the same afterwards.
 * - Work items (SPC-10): Globex's people, under Acme's organisation and their own, list and make items in Acme's
 *   project, read, change, cancel, restore and delete Acme's item (by key and by id), read its brief, history and
 *   comments, comment, add and remove a dependency and a link, and generate items from Acme's spec, exactly as for ones
 *   that do not exist, and no answer holds Acme's text; Acme's two items (kept between runs) read the same afterwards.
 * - Work item views (SPC-11): Globex's people, under Acme's organisation and their own, count Acme's project's item
 *   groups, bulk edit and move Acme's item (by key and by id), list and save views of Acme's project, change and delete
 *   Acme's shared view, and list, add, change and delete Acme's phases, exactly as for ones that do not exist; "My
 *   work" and its views under Acme's organisation answer as for an unknown organisation, and under Globex's own never
 *   hold Acme's items. Acme's view, phase and item (kept between runs) read the same afterwards.
 * - Versions (SPC-06): Globex's people, under Acme's organisation and their own, list, name, read, download, rename,
 *   compare and restore Acme's document's versions, read Acme's project's history, and preview and restore Acme's spec
 *   to a point in time, exactly as for ones that do not exist, and no answer holds Acme's text; Globex's owner comparing
 *   Globex's own document with Acme's version is answered as for an unknown version. Acme's named version (kept between
 *   runs), its named versions and its document's revision read the same afterwards.
 * - Pull requests (SPC-12): Globex's people, under Acme's organisation and their own, read Acme's item's pull request
 *   links (by key and by id), and read, change and re-scan Acme's project's pull request settings, exactly as for ones
 *   that do not exist; Acme's settings, repositories and links read the same afterwards.
 * - Agent chats (SAG-09): Globex's people, under Acme's organisation and their own, list Acme's project's chats, start
 *   one in it, and read, stream, send to, stop, apply and delete Acme's owner's chat, exactly as for ones that do not
 *   exist; chats are personal, so Acme's member and viewer get the same answers for it. Acme's owner's chat reads the
 *   same afterwards, and the owner deletes it (the positive control).
 * - System design documents (SPC-09): Globex's people, under Acme's organisation and their own, list Acme's project's
 *   system design documents, make one in it, change Acme's kept one, and read its links and backlinks, exactly as for
 *   ones that do not exist, and no answer holds its title; Acme's documents and links read the same afterwards.
 *
 * - Search (SPC-14): Globex's people search for the word of Acme's kept item under Acme's organisation (all projects
 *   and Acme's project) exactly as under one that does not exist, and under Globex's own (with Acme's project as
 *   `projectId`, Acme's key as `project:`, and `in:comments`) get no answer that holds Acme's item or names; Acme's owner
 *   finds the item before and after (the positive control).
 *
 * - Attachments (SPC-17, SAG-05): each run uploads a text file onto Acme's kept item and a PNG into Acme's document.
 *   Globex's people, under Acme's organisation and their own, make, read, complete, download, delete and list
 *   attachments on Acme's item, document and kept feedback item exactly as for ones that do not exist, Globex's own
 *   project naming Acme's item or document included, and no answer holds Acme's file names. Acme's owner reads both
 *   uploads and deletes them (the positive control); what Acme kept reads the same afterwards.
 * - Knowledge (SAG-02): the organisation's and the project's files, notes, uploads and search, a file's rename, move,
 *   retry, download and delete, and the knowledge links of Acme's item and document, answer Globex as unknown ones;
 *   Globex's own lists hold nothing of Acme's, and linking Acme's file to Globex's document is refused. Acme's owner
 *   finds both kept notes by search and downloads one (the positive control).
 * - The MCP endpoint (HND-01) with both kinds of token a client holds: a personal API token (HND-04) and an OAuth token
 *   (HND-06). Globex's owner and member call 18 tools with Acme's keys and ids and get the answers for unknown ones, and
 *   their lists and searches hold nothing of Acme's; Acme's item, comments, pending suggestions and feedback inbox read
 *   the same afterwards, while Acme's owner's token reads the item and finds it by search. An Acme viewer's tokens
 *   reach none of Acme's projects the viewer has no role in (a kept private project). A personal API token reaches only
 *   the organisation it was made in, though its person is in another (a person in both, local only).
 *
 * Against staging these run in M3 (#580).
 */
import { expect } from 'bun:test'
import {
  AddWorkItemDependencyBody,
  AddWorkItemLinkBody,
  ApprovePhaseBody,
  BulkUpdateWorkItemsBody,
  CancelWorkItemBody,
  CreateDocumentVersionBody,
  CreateProjectDocBody,
  CreateSavedViewBody,
  CreateWorkItemBody,
  CreateWorkItemCommentBody,
  CreateWorkItemPhaseBody,
  DecideSuggestionsBody,
  MoveWorkItemBody,
  RegisterSuggestionBody,
  RenameDocumentVersionBody,
  ReopenPhaseBody,
  RequestReviewBody,
  RestoreVersionBody,
  SPECS_COLLAB_CLOSE_CODES,
  SpecRestoreBody,
  UpdateApprovalPolicyBody,
  UpdateProjectDocBody,
  UpdateProjectSettingsBody,
  UpdateSavedViewBody,
  UpdateWorkItemBody,
  UpdateWorkItemPhaseBody,
  WorkItemStateBody,
} from '@nexgile/platform-client'
import { recordRoutes, skipCase, suiteCases, waitsFor, waitsForRoute } from './helpers/cases.ts'
import { call, callOk, callStream, comparable, socketOutcome, unknownId, type Session } from './helpers/http.ts'
import { comparableTool, mcpCall, oauthMcpToken, personalMcpToken, type McpToken } from './helpers/mcp.ts'
import { ensureLocalMember, leaked, listAll, secretsOf, world, type OrgSide, type World } from './helpers/world.ts'

const it = suiteCases('specs')
const TICKET = 'POST /api/v1/orgs/:orgId/documents/:documentId/collab-ticket'
const SOCKET = 'GET /api/v1/orgs/:orgId/collab'
const EVENTS = 'GET /api/v1/orgs/:orgId/spec-projects/:projectId/events'

const docOf = (org: OrgSide) => {
  const id = org.spec.documentIds[0]
  if (!id) throw new Error(`${org.name}'s spec has no document`)
  return id
}

async function ticketFor(w: World, org: OrgSide, who: Session): Promise<string> {
  const t = await callOk<{ ticket: string; access: string }>(w.target, who, 'POST', `/api/v1/orgs/${org.id}/documents/${docOf(org)}/collab-ticket`, {})
  return t.ticket
}

function socketUrl(w: World, orgId: string, ticket: string, documentId: string): string {
  const url = new URL(`/api/v1/orgs/${orgId}/collab`, w.target.web)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('ticket', ticket)
  url.searchParams.set('documentId', documentId)
  return url.toString()
}

it("Globex's co-editing ticket for Acme's document answers as for a document that does not exist", async () => {
  const w = await world()
  const problems: string[] = []
  for (const orgId of [w.acme.id, w.globex.id]) {
    for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
      const a = await call(w.target, who, 'POST', `/api/v1/orgs/${orgId}/documents/${docOf(w.acme)}/collab-ticket`, {})
      const b = await call(w.target, who, 'POST', `/api/v1/orgs/${orgId === w.acme.id ? unknownId() : orgId}/documents/${unknownId()}/collab-ticket`, {})
      const label = `${orgId === w.acme.id ? 'Acme org' : 'Globex org'} as ${who.email}`
      if (a.status !== 404) problems.push(`${label}: ${a.status} ${a.text.slice(0, 120)}`)
      else if (comparable(a) !== comparable(b)) problems.push(`${label}: ${comparable(a).slice(0, 160)} vs ${comparable(b).slice(0, 160)}`)
      const seen = leaked(a.text, secretsOf(w.acme))
      if (seen.length) problems.push(`${label}: the answer holds ${seen.join(', ')}`)
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner gets one
  expect((await ticketFor(w, w.acme, w.acme.owner)).length).toBeGreaterThan(16)
  recordRoutes('specs', [TICKET])
})

it("Globex cannot join Acme's co-editing channel: every attempt closes with 4401 before any message", async () => {
  const w = await world()
  const refused = SPECS_COLLAB_CLOSE_CODES.ticket
  const web = w.target.web
  const globexHeaders = { cookie: w.globex.owner.cookie, origin: web }
  const attempts: Array<[string, () => Promise<{ url: string; headers: Record<string, string> }>]> = [
    ["a Globex ticket on Acme's organisation and document", async () => ({ url: socketUrl(w, w.acme.id, await ticketFor(w, w.globex, w.globex.owner), docOf(w.acme)), headers: globexHeaders })],
    ["a Globex ticket for its own document on Acme's organisation", async () => ({ url: socketUrl(w, w.acme.id, await ticketFor(w, w.globex, w.globex.owner), docOf(w.globex)), headers: globexHeaders })],
    ["a Globex ticket on Globex's organisation with Acme's document", async () => ({ url: socketUrl(w, w.globex.id, await ticketFor(w, w.globex, w.globex.owner), docOf(w.acme)), headers: globexHeaders })],
    ["Acme's ticket with Globex's session", async () => ({ url: socketUrl(w, w.acme.id, await ticketFor(w, w.acme, w.acme.owner), docOf(w.acme)), headers: globexHeaders })],
    ["Acme's ticket and session from a foreign Origin", async () => ({ url: socketUrl(w, w.acme.id, await ticketFor(w, w.acme, w.acme.owner), docOf(w.acme)), headers: { cookie: w.acme.owner.cookie, origin: 'https://evil.example' } })],
    ['a ticket nobody was given', async () => ({ url: socketUrl(w, w.acme.id, 'x'.repeat(43), docOf(w.acme)), headers: globexHeaders })],
  ]
  const problems: string[] = []
  for (const [label, make] of attempts) {
    const { url, headers } = await make()
    const out = await socketOutcome(url, headers)
    if (out.closeCode !== refused || out.messages !== 0) problems.push(`${label}: ${JSON.stringify(out)}`)
  }
  expect(problems).toEqual([])
  // Positive control: Globex's own ticket, session and document open a channel that stays open and syncs
  const own = await socketOutcome(socketUrl(w, w.globex.id, await ticketFor(w, w.globex, w.globex.owner), docOf(w.globex)), globexHeaders, 2_000)
  expect(own.opened).toBe(true)
  expect(own.closeCode).toBeNull()
  expect(own.messages).toBeGreaterThan(0)
  recordRoutes('specs', [TICKET, SOCKET])
}, 120_000)

it('a co-editing ticket opens one channel: used again, even with its own session, it closes with 4401', async () => {
  const w = await world()
  const headers = { cookie: w.acme.owner.cookie, origin: w.target.web }
  const url = socketUrl(w, w.acme.id, await ticketFor(w, w.acme, w.acme.owner), docOf(w.acme))
  const first = await socketOutcome(url, headers, 1_500)
  expect([first.opened, first.closeCode]).toEqual([true, null])
  const again = await socketOutcome(url, headers)
  expect([again.closeCode, again.messages]).toEqual([SPECS_COLLAB_CLOSE_CODES.ticket, 0])
  recordRoutes('specs', [TICKET, SOCKET])
})

it("Globex's request for Acme's project event stream answers as for a project that does not exist", async () => {
  const w = await world()
  const path = (orgId: string, projectId: string) => `/api/v1/orgs/${orgId}/spec-projects/${projectId}/events`
  for (const who of [w.globex.owner, w.globex.viewer]) {
    for (const orgId of [w.acme.id, w.globex.id]) {
      const a = await callStream(w.target, who, path(orgId, w.acme.project.id))
      const b = await callStream(w.target, who, path(orgId === w.acme.id ? unknownId() : orgId, unknownId()))
      expect([who.email, a.status]).toEqual([who.email, 404])
      expect(comparable(a)).toBe(comparable(b))
    }
  }
  // Positive control: Acme's viewer gets the stream
  expect((await callStream(w.target, w.acme.viewer, path(w.acme.id, w.acme.project.id))).status).toBe(200)
  recordRoutes('specs', [EVENTS])
})

const SEARCH = '/api/v1/orgs/:orgId/specs-search'
/** A made-up word in the title of the item Acme keeps for the search case; no answer to Globex may hold it. */
const SEARCH_WORD = 'isolationquokkasearch'
const SEARCH_TITLE = `isolation (OPS-12): a work item kept for search ${SEARCH_WORD}`

it("Globex's search finds nothing of Acme's documents, comments or work items", async () => {
  const w = await world()
  if (!w.routes.has(`GET ${SEARCH}`)) waitsFor('SPC-14', 'search across specs')
  const kept = await acmeItem(w, SEARCH_TITLE)
  const ownSearch = `${fill(SEARCH, { orgId: w.acme.id })}?q=${SEARCH_WORD}`
  const findsIt = async () => (await callOk<{ items: Array<{ objectId: string }> }>(w.target, w.acme.owner, 'GET', ownSearch)).items.some((r) => r.objectId === kept.id)
  // Positive control: Acme's owner finds the kept item (items are indexed by a job after the change; one kept from
  // before the index existed is changed once so the job writes it)
  let found = await findsIt()
  if (!found) {
    await callOk(w.target, w.acme.owner, 'PATCH', fill(ITEM, { orgId: w.acme.id, key: kept.key }), UpdateWorkItemBody.parse({ version: kept.version, description: { purpose: `Kept so ${SEARCH_WORD} has a match.` } }))
    for (let i = 0; i < 15 && !found; i++) {
      await Bun.sleep(2000)
      found = await findsIt()
    }
  }
  expect(found).toBe(true)
  const secrets = [...secretsOf(w.acme), SEARCH_TITLE, kept.id]
  const problems: string[] = []
  const query = (orgId: string, extra = '') => `${fill(SEARCH, { orgId })}?q=${encodeURIComponent(`${extra}${SEARCH_WORD}`)}`
  const compare = async (label: string, who: Session, path: string, unknownPath: string) => {
    const a = await call(w.target, who, 'GET', path)
    const b = await call(w.target, who, 'GET', unknownPath)
    if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  // Globex's own search answers (its own results, if any), and nothing in it is Acme's
  const nothing = async (label: string, who: Session, path: string) => {
    const a = await call(w.target, who, 'GET', path)
    if (a.status !== 200) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    // under Acme's organisation: as for an organisation that does not exist
    await compare('search (Acme org)', who, query(w.acme.id), query(unknownId()))
    await compare('search one project (Acme org)', who, `${query(w.acme.id)}&projectId=${w.acme.project.id}`, `${query(unknownId())}&projectId=${unknownId()}`)
    // under Globex's own: Acme's project is a project that does not exist, and no result is Acme's
    await compare('search Acme\'s project (Globex org)', who, `${query(w.globex.id)}&projectId=${w.acme.project.id}`, `${query(w.globex.id)}&projectId=${unknownId()}`)
    await nothing('search (Globex org)', who, query(w.globex.id))
    await nothing('search with filters (Globex org)', who, query(w.globex.id, `project:${w.acme.project.key} in:items `))
    await nothing('search comments (Globex org)', who, query(w.globex.id, 'in:comments '))
  }
  expect(problems).toEqual([])
  // Positive control again: Acme's search is unchanged
  expect(await findsIt()).toBe(true)
  recordRoutes('specs', [`GET ${SEARCH}`])
}, 180_000)

const AGENT_CHATS = '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-chats'
const AGENT_CHAT = '/api/v1/orgs/:orgId/agent-chats/:chatId'

it("Globex cannot read or post to Acme's agent chats, nor can Acme's other people", async () => {
  const w = await world()
  if (!w.routes.has(`POST ${AGENT_CHATS}`)) waitsFor('SAG-09', 'agent chats')
  const acme = `/api/v1/orgs/${w.acme.id}`
  const made = await callOk<{ chat: { id: string } }>(w.target, w.acme.owner, 'POST', `${acme}/spec-projects/${w.acme.project.id}/agent-chats`, { context: { documentId: docOf(w.acme) } })
  const chatId = made.chat.id
  try {
    const before = comparable(await call(w.target, w.acme.owner, 'GET', `${acme}/agent-chats/${chatId}`))
    // [label, method, path under an organisation for a chat and a project, body]
    const attempts: Array<[string, string, (orgId: string, chat: string, project: string) => string, unknown]> = [
      ['list', 'GET', (o, _c, p) => `/api/v1/orgs/${o}/spec-projects/${p}/agent-chats`, undefined],
      ['start', 'POST', (o, _c, p) => `/api/v1/orgs/${o}/spec-projects/${p}/agent-chats`, {}],
      ['read', 'GET', (o, c) => `/api/v1/orgs/${o}/agent-chats/${c}`, undefined],
      // the answer stream answers 404 before any event, as for a chat that is not there
      ['stream', 'GET', (o, c) => `/api/v1/orgs/${o}/agent-chats/${c}/events`, undefined],
      ['send', 'POST', (o, c) => `/api/v1/orgs/${o}/agent-chats/${c}/messages`, { text: 'What does the spec say about sign-in?' }],
      ['stop', 'POST', (o, c) => `/api/v1/orgs/${o}/agent-chats/${c}/cancel`, undefined],
      ['apply', 'POST', (o, c) => `/api/v1/orgs/${o}/agent-chats/${c}/messages/${unknownId()}/apply`, { proposalId: 'p1' }],
      ['delete', 'DELETE', (o, c) => `/api/v1/orgs/${o}/agent-chats/${c}`, undefined],
    ]
    const problems: string[] = []
    const check = async (label: string, who: Session, method: string, path: string, unknownPath: string, body: unknown) => {
      const a = await call(w.target, who, method, path, body)
      const b = await call(w.target, who, method, unknownPath, body)
      if (a.status !== 404) problems.push(`${label}: ${a.status} ${a.text.slice(0, 120)}`)
      else if (comparable(a) !== comparable(b)) problems.push(`${label}: ${comparable(a).slice(0, 160)} vs ${comparable(b).slice(0, 160)}`)
      const seen = leaked(a.text, secretsOf(w.acme))
      if (seen.length) problems.push(`${label}: the answer holds ${seen.join(', ')}`)
    }
    for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
      for (const orgId of [w.acme.id, w.globex.id]) {
        for (const [what, method, path, body] of attempts) {
          const unknownOrg = orgId === w.acme.id ? unknownId() : orgId
          await check(`${what} (${orgId === w.acme.id ? 'Acme org' : 'Globex org'}) as ${who.email}`, who, method, path(orgId, chatId, w.acme.project.id), path(unknownOrg, unknownId(), unknownId()), body)
        }
      }
    }
    // Chats are personal: Acme's member and viewer see the owner's chat as one that does not exist
    for (const who of [w.acme.member, w.acme.viewer]) {
      for (const [what, method, path, body] of attempts.filter(([what]) => what !== 'list' && what !== 'start')) {
        await check(`${what} of the owner's chat as ${who.email}`, who, method, path(w.acme.id, chatId, w.acme.project.id), path(w.acme.id, unknownId(), w.acme.project.id), body)
      }
      const listed = await callOk<{ items: Array<{ id: string }> }>(w.target, who, 'GET', `${acme}/spec-projects/${w.acme.project.id}/agent-chats`)
      if (listed.items.some((c) => c.id === chatId)) problems.push(`list as ${who.email}: holds the owner's chat`)
    }
    expect(problems).toEqual([])
    expect(comparable(await call(w.target, w.acme.owner, 'GET', `${acme}/agent-chats/${chatId}`))).toBe(before)
  } finally {
    // Positive control: the owner deletes their chat
    expect((await call(w.target, w.acme.owner, 'DELETE', `${acme}/agent-chats/${chatId}`)).status).toBe(204)
  }
  recordRoutes('specs', [
    `GET ${AGENT_CHATS}`,
    `POST ${AGENT_CHATS}`,
    `GET ${AGENT_CHAT}`,
    `GET ${AGENT_CHAT}/events`,
    `POST ${AGENT_CHAT}/messages`,
    `POST ${AGENT_CHAT}/cancel`,
    `POST ${AGENT_CHAT}/messages/:messageId/apply`,
    `DELETE ${AGENT_CHAT}`,
  ])
})

const DOC_SUGGESTIONS = '/api/v1/orgs/:orgId/documents/:documentId/suggestions'
const DOC_REGISTER = `${DOC_SUGGESTIONS}/register`
const DOC_DECIDE = `${DOC_SUGGESTIONS}/decide`
const SUGGESTION = '/api/v1/orgs/:orgId/suggestions/:suggestionId'
/** The note of the suggestion the case keeps on Acme's spec document, found again on the next run. */
const SUGGESTION_NOTE = 'isolation (OPS-12): kept pending on purpose'
const fill = (path: string, values: Record<string, string>) => path.replace(/:([A-Za-z]+)/g, (_, n: string) => values[n]!)

/**
 * The anchor of a suggestion on an organisation's spec document: the first second-level heading's text (unique in
 * SPC-01's template, `Introduction`); a `<…>` placeholder of the template is a raw block, which suggestions may not change.
 */
async function firstHeadingAnchor(w: World, org: OrgSide, documentId: string): Promise<{ anchor: { quote: { exact: string } } }> {
  const md = await call(w.target, org.owner, 'GET', fill('/api/v1/orgs/:orgId/documents/:documentId/markdown', { orgId: org.id, documentId }))
  const text = typeof md.json === 'object' && md.json && 'markdown' in md.json ? String((md.json as { markdown: unknown }).markdown) : md.text
  const line = text.split('\n').map((l) => l.trim()).find((l) => /^## \S/.test(l))?.slice(3).trim() ?? ''
  if (!line) throw new Error(`${org.slug}'s spec document ${documentId} has no second-level heading to anchor a suggestion to`)
  return { anchor: { quote: { exact: line } } }
}

/** The body a writer's editor sends to register suggestion `id` (SPC-04), checked against the route's schema. */
function registerBody(id: string, from: { anchor: unknown }): Record<string, unknown> {
  return RegisterSuggestionBody.parse({ id, kind: 'insert', anchor: from.anchor }) as Record<string, unknown>
}

/** A pending suggestion of Acme's owner on Acme's spec document (SPC-04): the one an earlier run left, else a new one. */
async function acmeSuggestion(w: World, documentId: string): Promise<{ id: string; body: Record<string, unknown> & { anchor: unknown } }> {
  const list = fill(DOC_SUGGESTIONS, { orgId: w.acme.id, documentId })
  const pending = await callOk<{ items: Array<{ id: string; note: string | null; status: string }> }>(w.target, w.acme.owner, 'GET', `${list}?status=pending`)
  const body = { kind: 'insert', ...(await firstHeadingAnchor(w, w.acme, documentId)), text: ' (isolation)', note: SUGGESTION_NOTE }
  const kept = pending.items.find((s) => s.note === SUGGESTION_NOTE)
  if (kept) return { id: kept.id, body }
  const made = await callOk<{ id: string }>(w.target, w.acme.owner, 'POST', list, body, 201)
  return { id: made.id, body }
}

it("Globex cannot read, make or decide Acme's suggestions", async () => {
  const w = await world()
  if (!w.routes.has(`POST ${DOC_SUGGESTIONS}`)) waitsFor('SPC-04', 'tracked suggestions')
  const documentId = w.acme.spec.documentIds[0]!
  const mine = await acmeSuggestion(w, documentId)
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status < 400) problems.push(`${label} as ${who.email}: ${a.status}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secretsOf(w.acme))
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    // Under Acme's organisation, and under Globex's own with Acme's ids
    for (const orgId of [w.acme.id, w.globex.id]) {
      const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
      await compare(`list (${org})`, who, 'GET', fill(DOC_SUGGESTIONS, { orgId, documentId }), fill(DOC_SUGGESTIONS, { orgId, documentId: unknownId() }))
      await compare(`suggest (${org})`, who, 'POST', fill(DOC_SUGGESTIONS, { orgId, documentId }), fill(DOC_SUGGESTIONS, { orgId, documentId: unknownId() }), mine.body)
      await compare(`read (${org})`, who, 'GET', fill(SUGGESTION, { orgId, suggestionId: mine.id }), fill(SUGGESTION, { orgId, suggestionId: unknownId() }))
      for (const decide of ['accept', 'reject', 'withdraw']) {
        await compare(`${decide} (${org})`, who, 'POST', `${fill(SUGGESTION, { orgId, suggestionId: mine.id })}/${decide}`, `${fill(SUGGESTION, { orgId, suggestionId: unknownId() })}/${decide}`, {})
      }
      // A writer's editor registers the id of marks it wrote: an unused id, the same in both requests
      await compare(`register (${org})`, who, 'POST', fill(DOC_REGISTER, { orgId, documentId }), fill(DOC_REGISTER, { orgId, documentId: unknownId() }), registerBody(Bun.randomUUIDv7(), mine.body))
      // "Accept all" and "Reject all" on the document: everything pending, or Acme's suggestion by its id
      for (const body of [{ decision: 'accept' }, { decision: 'reject', ids: [mine.id] }]) {
        await compare(`bulk ${body.decision} (${org})`, who, 'POST', fill(DOC_DECIDE, { orgId, documentId }), fill(DOC_DECIDE, { orgId, documentId: unknownId() }), DecideSuggestionsBody.parse(body))
      }
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner reads it, still pending (none of Globex's decisions took), and lists it
  const own = await callOk<{ id: string; status: string; documentId: string }>(w.target, w.acme.owner, 'GET', fill(SUGGESTION, { orgId: w.acme.id, suggestionId: mine.id }))
  expect([own.id, own.status, own.documentId]).toEqual([mine.id, 'pending', documentId])
  const listed = await call(w.target, w.acme.owner, 'GET', fill(DOC_SUGGESTIONS, { orgId: w.acme.id, documentId }))
  expect(listed.text).toContain(mine.id)
  recordRoutes('specs', [`GET ${DOC_SUGGESTIONS}`, `POST ${DOC_SUGGESTIONS}`, `POST ${DOC_REGISTER}`, `POST ${DOC_DECIDE}`, `GET ${SUGGESTION}`, ...['accept', 'reject', 'withdraw'].map((d) => `POST ${SUGGESTION}/${d}`)])
})

/**
 * What SPC-04's `register` answered for another organisation's suggestion id when OPS-12 found it (reported on #446,
 * fixed by SPC-04's migration 0042, which made ids unique per organisation).
 */
const ID_TAKEN = 'suggestion_id_taken'

it("Globex cannot tell Acme's suggestion ids from unused ones by registering one on its own document", async () => {
  const w = await world()
  if (!w.routes.has(`POST ${DOC_REGISTER}`)) waitsFor('SPC-04', "registering a writer's suggestion")
  // An Acme suggestion of its own, withdrawn at once: a fixed server gives Globex a row with this id, which must not be
  // the id the case above reads under Globex's organisation
  const acmeDoc = w.acme.spec.documentIds[0]!
  const acmeBody = { kind: 'insert', ...(await firstHeadingAnchor(w, w.acme, acmeDoc)), text: ' (isolation)', note: 'isolation (OPS-12): id probe' }
  const probe = await callOk<{ id: string }>(w.target, w.acme.owner, 'POST', fill(DOC_SUGGESTIONS, { orgId: w.acme.id, documentId: acmeDoc }), acmeBody, 201)
  await callOk(w.target, w.acme.owner, 'POST', `${fill(SUGGESTION, { orgId: w.acme.id, suggestionId: probe.id })}/withdraw`)
  // Globex's owner, a writer of Globex's own document, registers Acme's id there, and an unused one
  const globexDoc = w.globex.spec.documentIds[0]!
  const register = fill(DOC_REGISTER, { orgId: w.globex.id, documentId: globexDoc })
  const anchor = await firstHeadingAnchor(w, w.globex, globexDoc)
  const unused = Bun.randomUUIDv7()
  const made: string[] = []
  try {
    const theirs = await call(w.target, w.globex.owner, 'POST', register, registerBody(probe.id, anchor))
    const fresh = await call(w.target, w.globex.owner, 'POST', register, registerBody(unused, anchor))
    for (const [answer, id] of [[theirs, probe.id], [fresh, unused]] as const) if (answer.status < 300) made.push(id)
    // Positive control: the request is one Globex's owner may make
    expect([fresh.status, (fresh.json as { id?: string } | null)?.id]).toEqual([200, unused])
    // Whatever Globex was told, Acme's suggestion is still Acme's, on Acme's document
    const still = await callOk<{ documentId: string; status: string }>(w.target, w.acme.owner, 'GET', fill(SUGGESTION, { orgId: w.acme.id, suggestionId: probe.id }))
    expect([still.documentId, still.status]).toEqual([acmeDoc, 'withdrawn'])
    const code = (theirs.json as { error?: { code?: string } } | null)?.error?.code
    if (theirs.status === 409 && code === ID_TAKEN) {
      throw new Error(`register answers 409 ${ID_TAKEN} for another organisation's suggestion id again, and 200 for an unused one: the finding of #446, fixed by SPC-04's migration 0042 (ids unique per organisation), is back`)
    }
    expect([theirs.status, code ?? null]).toEqual([fresh.status, null])
  } finally {
    for (const id of made) await call(w.target, w.globex.owner, 'POST', `${fill(SUGGESTION, { orgId: w.globex.id, suggestionId: id })}/withdraw`)
  }
  recordRoutes('specs', [`POST ${DOC_REGISTER}`])
})

const DOC_THREADS = '/api/v1/orgs/:orgId/documents/:documentId/comment-threads'
const THREAD = '/api/v1/orgs/:orgId/comment-threads/:threadId'
const COMMENT = '/api/v1/orgs/:orgId/comments/:commentId'
/** The bodies of the thread the case keeps on Acme's spec document; no answer to Globex may hold them. */
const THREAD_BODY = 'isolation (OPS-12): a thread kept open on purpose'
const REPLY_BODY = 'isolation (OPS-12): its reply'

interface CommentThread {
  id: string
  status: string
  comments: Array<{ id: string; body: string }>
}

/** Acme's owner's open thread on Acme's spec document, with a reply (SPC-05): the one an earlier run left, else a new one. */
async function acmeThread(w: World, documentId: string): Promise<CommentThread> {
  const list = fill(DOC_THREADS, { orgId: w.acme.id, documentId })
  const all = await callOk<{ items: CommentThread[] }>(w.target, w.acme.owner, 'GET', `${list}?status=all`)
  const kept = all.items.find((t) => t.comments[0]?.body === THREAD_BODY)
  if (kept && kept.status === 'open' && kept.comments.some((c) => c.body === REPLY_BODY)) return kept
  const thread = kept ?? (await callOk<CommentThread>(w.target, w.acme.owner, 'POST', list, { anchor: { type: 'document' }, body: THREAD_BODY }, 201))
  const path = fill(THREAD, { orgId: w.acme.id, threadId: thread.id })
  if (thread.status !== 'open') await callOk(w.target, w.acme.owner, 'POST', `${path}/reopen`, {})
  if (!thread.comments.some((c) => c.body === REPLY_BODY)) await callOk(w.target, w.acme.owner, 'POST', `${path}/comments`, { body: REPLY_BODY }, 201)
  return (await callOk<{ items: CommentThread[] }>(w.target, w.acme.owner, 'GET', `${list}?status=all`)).items.find((t) => t.id === thread.id)!
}

it("Globex cannot read or write Acme's comments", async () => {
  const w = await world()
  if (!w.routes.has(`POST ${DOC_THREADS}`)) waitsFor('SPC-05', 'threaded comments')
  const documentId = w.acme.spec.documentIds[0]!
  const mine = await acmeThread(w, documentId)
  const reply = mine.comments.find((c) => c.body === REPLY_BODY)!
  const secrets = [...secretsOf(w.acme), THREAD_BODY, REPLY_BODY]
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status < 400) problems.push(`${label} as ${who.email}: ${a.status}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  const thread = (orgId: string, threadId: string) => fill(THREAD, { orgId, threadId })
  const comment = (orgId: string, commentId: string) => fill(COMMENT, { orgId, commentId })
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    // Under Acme's organisation, and under Globex's own with Acme's ids
    for (const orgId of [w.acme.id, w.globex.id]) {
      const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
      await compare(`list threads (${org})`, who, 'GET', `${fill(DOC_THREADS, { orgId, documentId })}?status=all`, `${fill(DOC_THREADS, { orgId, documentId: unknownId() })}?status=all`)
      await compare(`start a thread (${org})`, who, 'POST', fill(DOC_THREADS, { orgId, documentId }), fill(DOC_THREADS, { orgId, documentId: unknownId() }), { anchor: { type: 'document' }, body: 'Globex was here' })
      await compare(`reply (${org})`, who, 'POST', `${thread(orgId, mine.id)}/comments`, `${thread(orgId, unknownId())}/comments`, { body: 'Globex was here' })
      await compare(`edit (${org})`, who, 'PATCH', comment(orgId, reply.id), comment(orgId, unknownId()), { body: 'Globex was here' })
      await compare(`delete (${org})`, who, 'DELETE', comment(orgId, reply.id), comment(orgId, unknownId()))
      for (const act of ['resolve', 'reopen', 'read']) {
        await compare(`${act} (${org})`, who, 'POST', `${thread(orgId, mine.id)}/${act}`, `${thread(orgId, unknownId())}/${act}`, {})
      }
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner lists the thread, still open, with the same comments and bodies
  const after = (await callOk<{ items: CommentThread[] }>(w.target, w.acme.owner, 'GET', `${fill(DOC_THREADS, { orgId: w.acme.id, documentId })}?status=all`)).items.find((t) => t.id === mine.id)
  expect([after?.status, after?.comments.map((c) => [c.id, c.body])]).toEqual(['open', mine.comments.map((c) => [c.id, c.body])])
  recordRoutes('specs', [`GET ${DOC_THREADS}`, `POST ${DOC_THREADS}`, `POST ${THREAD}/comments`, `PATCH ${COMMENT}`, `DELETE ${COMMENT}`, ...['resolve', 'reopen', 'read'].map((a) => `POST ${THREAD}/${a}`)])
})

const SPEC_APPROVALS = '/api/v1/orgs/:orgId/specs/:specId/approvals'
const SPEC_POLICY = '/api/v1/orgs/:orgId/specs/:specId/approval-policy'
const SPEC_PHASE = '/api/v1/orgs/:orgId/specs/:specId/phases/:phase'

it("Globex cannot read or decide Acme's approvals", async () => {
  const w = await world()
  if (!w.routes.has(`GET ${SPEC_APPROVALS}`)) waitsFor('SPC-07', 'approvals')
  const specId = w.acme.spec.id
  const own = async () => {
    const approvals = await callOk(w.target, w.acme.owner, 'GET', fill(SPEC_APPROVALS, { orgId: w.acme.id, specId }))
    const spec = await callOk<{ workflow: unknown; documents: Array<{ kind: string; revision: number }> }>(w.target, w.acme.owner, 'GET', `/api/v1/orgs/${w.acme.id}/specs/${specId}`)
    return { approvals: JSON.stringify(approvals), workflow: JSON.stringify(spec.workflow), revision: spec.documents.find((d) => d.kind === 'requirements')?.revision ?? 1 }
  }
  const before = await own()
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secretsOf(w.acme))
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  // Bodies the routes accept (SPC-07's own schemas), so only the refusal can answer
  const approve = ApprovePhaseBody.parse({ revision: before.revision, note: 'Globex approves' })
  const reopen = ReopenPhaseBody.parse({ reason: 'Globex reopens' })
  const review = RequestReviewBody.parse({ userIds: [unknownId()] })
  const policy = UpdateApprovalPolicyBody.parse({ required: 1 })
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    // Under Acme's organisation, and under Globex's own with Acme's spec
    for (const orgId of [w.acme.id, w.globex.id]) {
      const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
      const at = (path: string, id: string, phase = 'requirements') => fill(path, { orgId, specId: id, phase })
      await compare(`read approvals (${org})`, who, 'GET', at(SPEC_APPROVALS, specId), at(SPEC_APPROVALS, unknownId()))
      await compare(`change the policy (${org})`, who, 'PATCH', at(SPEC_POLICY, specId), at(SPEC_POLICY, unknownId()), policy)
      await compare(`approve (${org})`, who, 'POST', `${at(SPEC_PHASE, specId)}/approve`, `${at(SPEC_PHASE, unknownId())}/approve`, approve)
      await compare(`withdraw (${org})`, who, 'POST', `${at(SPEC_PHASE, specId)}/approvals/withdraw`, `${at(SPEC_PHASE, unknownId())}/approvals/withdraw`)
      await compare(`finish (${org})`, who, 'POST', `${at(SPEC_PHASE, specId)}/finish`, `${at(SPEC_PHASE, unknownId())}/finish`)
      await compare(`reopen (${org})`, who, 'POST', `${at(SPEC_PHASE, specId)}/reopen`, `${at(SPEC_PHASE, unknownId())}/reopen`, reopen)
      await compare(`request a review (${org})`, who, 'POST', `${at(SPEC_PHASE, specId)}/review-requests`, `${at(SPEC_PHASE, unknownId())}/review-requests`, review)
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner reads the same approvals, policy and workflow as before
  const after = await own()
  expect([after.approvals, after.workflow]).toEqual([before.approvals, before.workflow])
  recordRoutes('specs', [`GET ${SPEC_APPROVALS}`, `PATCH ${SPEC_POLICY}`, ...['approve', 'approvals/withdraw', 'finish', 'reopen', 'review-requests'].map((a) => `POST ${SPEC_PHASE}/${a}`)])
})

const PROJECT_ITEMS = '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items'
const ITEM = '/api/v1/orgs/:orgId/work-items/:key'
const GENERATE = '/api/v1/orgs/:orgId/specs/:specId/work-items/generate'
/** The titles of the two items and the body of the comment the case keeps in Acme's project; no answer to Globex may hold them. */
const ITEM_TITLE = 'isolation (OPS-12): a work item kept on purpose'
const WAITED_TITLE = 'isolation (OPS-12): the item it waits for'
const ITEM_COMMENT = 'isolation (OPS-12): a comment on the kept work item'

interface KeptItem {
  id: string
  key: string
  version: number
  title: string
  status: string
  waitsFor: Array<{ key: string }>
}

/** An item of Acme's owner in Acme's project with `title` (SPC-10): the one an earlier run left, else a new one. */
async function acmeItem(w: World, title: string): Promise<KeptItem> {
  const list = fill(PROJECT_ITEMS, { orgId: w.acme.id, projectId: w.acme.project.id })
  const found = await callOk<{ items: Array<{ key: string; title: string }> }>(w.target, w.acme.owner, 'GET', `${list}?q=${encodeURIComponent('isolation')}&limit=100`)
  const key = found.items.find((i) => i.title === title)?.key ?? (await callOk<{ key: string }>(w.target, w.acme.owner, 'POST', list, CreateWorkItemBody.parse({ title }))).key
  return callOk<KeptItem>(w.target, w.acme.owner, 'GET', fill(ITEM, { orgId: w.acme.id, key }))
}

/** Acme's kept item, waiting for the other kept item and with Acme's comment: what Globex must neither see nor change. */
async function acmeItems(w: World): Promise<{ item: KeptItem; waited: KeptItem }> {
  const waited = await acmeItem(w, WAITED_TITLE)
  let item = await acmeItem(w, ITEM_TITLE)
  const path = fill(ITEM, { orgId: w.acme.id, key: item.key })
  if (!item.waitsFor.some((d) => d.key === waited.key)) {
    await callOk(w.target, w.acme.owner, 'POST', `${path}/dependencies`, AddWorkItemDependencyBody.parse({ waitsFor: waited.key }))
    item = await callOk<KeptItem>(w.target, w.acme.owner, 'GET', path)
  }
  const comments = await callOk<{ items: Array<{ body: string }> }>(w.target, w.acme.owner, 'GET', `${path}/comments`)
  if (!comments.items.some((c) => c.body === ITEM_COMMENT)) await callOk(w.target, w.acme.owner, 'POST', `${path}/comments`, CreateWorkItemCommentBody.parse({ body: ITEM_COMMENT }))
  return { item, waited }
}

it("Globex cannot read or change Acme's work items", async () => {
  const w = await world()
  if (!w.routes.has(`GET ${ITEM}`)) waitsFor('SPC-10', 'work items')
  const { item, waited } = await acmeItems(w)
  const own = async () => {
    const path = fill(ITEM, { orgId: w.acme.id, key: item.key })
    const read = await callOk<KeptItem>(w.target, w.acme.owner, 'GET', path)
    const comments = await callOk<{ items: Array<{ id: string; body: string }> }>(w.target, w.acme.owner, 'GET', `${path}/comments`)
    const events = await callOk<{ items: Array<{ id: string }> }>(w.target, w.acme.owner, 'GET', `${path}/events?limit=100`)
    const listed = await callOk<{ items: Array<{ key: string }> }>(w.target, w.acme.owner, 'GET', `${fill(PROJECT_ITEMS, { orgId: w.acme.id, projectId: w.acme.project.id })}?limit=100`)
    return JSON.stringify({ item: [read.id, read.version, read.title, read.status, read.waitsFor.map((d) => d.key)], comments: comments.items.map((c) => [c.id, c.body]), events: events.items.map((e) => e.id), keys: listed.items.map((i) => i.key) })
  }
  const before = await own()
  const secrets = [...secretsOf(w.acme), ITEM_TITLE, WAITED_TITLE, ITEM_COMMENT]
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  // Bodies the routes accept (SPC-10's own schemas), so only the refusal can answer
  const create = CreateWorkItemBody.parse({ title: 'Globex was here' })
  const update = UpdateWorkItemBody.parse({ version: item.version, title: 'Globex was here' })
  const cancel = CancelWorkItemBody.parse({ version: item.version, children: true })
  const restore = WorkItemStateBody.parse({})
  const depend = AddWorkItemDependencyBody.parse({ waitsFor: waited.key })
  const link = AddWorkItemLinkBody.parse({ kind: 'thread', workspaceId: unknownId(), threadId: 'isolation-thread' })
  const comment = CreateWorkItemCommentBody.parse({ body: 'Globex was here' })
  // An unknown item has a key of the same shape (a number nobody has) and an unknown id
  const unknownKey = `${w.acme.project.key}-99999999`
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    // Under Acme's organisation, and under Globex's own with Acme's project, spec and item
    for (const orgId of [w.acme.id, w.globex.id]) {
      const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
      const items = (projectId: string) => fill(PROJECT_ITEMS, { orgId, projectId })
      await compare(`list (${org})`, who, 'GET', items(w.acme.project.id), items(unknownId()))
      await compare(`create (${org})`, who, 'POST', items(w.acme.project.id), items(unknownId()), create)
      await compare(`generate (${org})`, who, 'POST', fill(GENERATE, { orgId, specId: w.acme.spec.id }), fill(GENERATE, { orgId, specId: unknownId() }))
      for (const [ref, unknownRef] of [[item.key, unknownKey], [item.id, unknownId()]] as const) {
        const by = ref === item.key ? 'by key' : 'by id'
        const at = (key: string) => fill(ITEM, { orgId, key })
        await compare(`read ${by} (${org})`, who, 'GET', at(ref), at(unknownRef))
        await compare(`read the brief ${by} (${org})`, who, 'GET', `${at(ref)}?include=brief`, `${at(unknownRef)}?include=brief`)
        await compare(`change ${by} (${org})`, who, 'PATCH', at(ref), at(unknownRef), update)
        await compare(`cancel ${by} (${org})`, who, 'POST', `${at(ref)}/cancel`, `${at(unknownRef)}/cancel`, cancel)
        await compare(`restore ${by} (${org})`, who, 'POST', `${at(ref)}/restore`, `${at(unknownRef)}/restore`, restore)
        await compare(`history ${by} (${org})`, who, 'GET', `${at(ref)}/events`, `${at(unknownRef)}/events`)
        await compare(`comments ${by} (${org})`, who, 'GET', `${at(ref)}/comments`, `${at(unknownRef)}/comments`)
        await compare(`comment ${by} (${org})`, who, 'POST', `${at(ref)}/comments`, `${at(unknownRef)}/comments`, comment)
        await compare(`add a dependency ${by} (${org})`, who, 'POST', `${at(ref)}/dependencies`, `${at(unknownRef)}/dependencies`, depend)
        await compare(`remove a dependency ${by} (${org})`, who, 'DELETE', `${at(ref)}/dependencies/${waited.key}`, `${at(unknownRef)}/dependencies/${waited.key}`)
        await compare(`link ${by} (${org})`, who, 'POST', `${at(ref)}/links`, `${at(unknownRef)}/links`, link)
        await compare(`unlink ${by} (${org})`, who, 'DELETE', `${at(ref)}/links/${unknownId()}`, `${at(unknownRef)}/links/${unknownId()}`)
        await compare(`delete ${by} (${org})`, who, 'DELETE', at(ref), at(unknownRef))
      }
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner reads the same item, dependency, comments, history and list as before
  expect(await own()).toBe(before)
  recordRoutes('specs', [
    `GET ${PROJECT_ITEMS}`,
    `POST ${PROJECT_ITEMS}`,
    `POST ${GENERATE}`,
    `GET ${ITEM}`,
    `PATCH ${ITEM}`,
    `DELETE ${ITEM}`,
    ...['cancel', 'restore', 'comments', 'dependencies', 'links'].map((a) => `POST ${ITEM}/${a}`),
    ...['events', 'comments'].map((a) => `GET ${ITEM}/${a}`),
    `DELETE ${ITEM}/dependencies/:otherKey`,
    `DELETE ${ITEM}/links/:linkId`,
  ])
}, 180_000)

const ITEM_GROUPS = '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items/groups'
const ITEMS_BULK = '/api/v1/orgs/:orgId/spec-projects/:projectId/work-items/bulk'
const MY_WORK = '/api/v1/orgs/:orgId/work-items'
const PROJECT_VIEWS = '/api/v1/orgs/:orgId/spec-projects/:projectId/views'
const MY_WORK_VIEWS = '/api/v1/orgs/:orgId/my-work/views'
const VIEW = '/api/v1/orgs/:orgId/views/:viewId'
const PROJECT_PHASES = '/api/v1/orgs/:orgId/spec-projects/:projectId/phases'
const PHASE = '/api/v1/orgs/:orgId/phases/:phaseId'
/** The names of the view and the phase the case keeps in Acme's project; no answer to Globex may hold them. */
const VIEW_NAME = 'isolation (OPS-12): a shared view kept on purpose'
const PHASE_NAME = 'isolation (OPS-12): a phase kept on purpose'

/** Acme's shared view and phase (SPC-11): the ones an earlier run left, else new ones. */
async function acmeViewAndPhase(w: World): Promise<{ viewId: string; phaseId: string }> {
  const at = { orgId: w.acme.id, projectId: w.acme.project.id }
  const views = await callOk<{ items: Array<{ id: string; name: string }> }>(w.target, w.acme.owner, 'GET', fill(PROJECT_VIEWS, at))
  const viewId =
    views.items.find((v) => v.name === VIEW_NAME)?.id ??
    (await callOk<{ id: string }>(w.target, w.acme.owner, 'POST', fill(PROJECT_VIEWS, at), CreateSavedViewBody.parse({ name: VIEW_NAME, kind: 'board', query: { status: ['ready'] }, shared: true }))).id
  const phases = await callOk<{ items: Array<{ id: string; name: string }> }>(w.target, w.acme.owner, 'GET', fill(PROJECT_PHASES, at))
  const phaseId = phases.items.find((p) => p.name === PHASE_NAME)?.id ?? (await callOk<{ id: string }>(w.target, w.acme.owner, 'POST', fill(PROJECT_PHASES, at), CreateWorkItemPhaseBody.parse({ name: PHASE_NAME }))).id
  return { viewId, phaseId }
}

it("Globex cannot count, bulk edit or move Acme's items, or see or change Acme's views and phases", async () => {
  const w = await world()
  if (!w.routes.has(`GET ${ITEM_GROUPS}`)) waitsFor('SPC-11', 'work item views')
  const { item, waited } = await acmeItems(w)
  const { viewId, phaseId } = await acmeViewAndPhase(w)
  const at = { orgId: w.acme.id, projectId: w.acme.project.id }
  const own = async () => {
    const read = await callOk<KeptItem>(w.target, w.acme.owner, 'GET', fill(ITEM, { orgId: w.acme.id, key: item.key }))
    const views = await callOk<{ items: Array<{ id: string; name: string; updatedAt: string }> }>(w.target, w.acme.owner, 'GET', fill(PROJECT_VIEWS, at))
    const phases = await callOk<{ items: Array<{ id: string; name: string; position: number; updatedAt: string }> }>(w.target, w.acme.owner, 'GET', fill(PROJECT_PHASES, at))
    const groups = await callOk<{ total: number }>(w.target, w.acme.owner, 'GET', `${fill(ITEM_GROUPS, at)}?groupBy=status`)
    return JSON.stringify({
      item: [read.id, read.version, read.title, read.status],
      views: views.items.map((v) => [v.id, v.name, v.updatedAt]),
      phases: phases.items.map((p) => [p.id, p.name, p.position, p.updatedAt]),
      total: groups.total,
    })
  }
  const before = await own()
  const secrets = [...secretsOf(w.acme), ITEM_TITLE, WAITED_TITLE, VIEW_NAME, PHASE_NAME]
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  // Bodies the routes accept (SPC-11's own schemas), so only the refusal can answer
  const bulk = BulkUpdateWorkItemsBody.parse({ items: [{ key: item.key, version: item.version }], set: { priority: 'urgent' } })
  const move = MoveWorkItemBody.parse({ version: item.version, status: 'in_progress', after: waited.key })
  const view = CreateSavedViewBody.parse({ name: 'Globex was here', kind: 'table', query: {} })
  const viewChange = UpdateSavedViewBody.parse({ name: 'Globex was here' })
  const phase = CreateWorkItemPhaseBody.parse({ name: 'Globex was here' })
  const phaseChange = UpdateWorkItemPhaseBody.parse({ name: 'Globex was here', position: 0 })
  const unknownKey = `${w.acme.project.key}-99999999`
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    for (const orgId of [w.acme.id, w.globex.id]) {
      const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
      const project = (route: string, projectId: string) => fill(route, { orgId, projectId })
      await compare(`groups (${org})`, who, 'GET', `${project(ITEM_GROUPS, w.acme.project.id)}?groupBy=status`, `${project(ITEM_GROUPS, unknownId())}?groupBy=status`)
      await compare(`bulk edit (${org})`, who, 'PATCH', project(ITEMS_BULK, w.acme.project.id), project(ITEMS_BULK, unknownId()), bulk)
      for (const [ref, unknownRef] of [[item.key, unknownKey], [item.id, unknownId()]] as const) {
        const by = ref === item.key ? 'by key' : 'by id'
        await compare(`move ${by} (${org})`, who, 'POST', `${fill(ITEM, { orgId, key: ref })}/move`, `${fill(ITEM, { orgId, key: unknownRef })}/move`, move)
      }
      await compare(`list views (${org})`, who, 'GET', project(PROJECT_VIEWS, w.acme.project.id), project(PROJECT_VIEWS, unknownId()))
      await compare(`save a view (${org})`, who, 'POST', project(PROJECT_VIEWS, w.acme.project.id), project(PROJECT_VIEWS, unknownId()), view)
      await compare(`change a view (${org})`, who, 'PATCH', fill(VIEW, { orgId, viewId }), fill(VIEW, { orgId, viewId: unknownId() }), viewChange)
      await compare(`delete a view (${org})`, who, 'DELETE', fill(VIEW, { orgId, viewId }), fill(VIEW, { orgId, viewId: unknownId() }))
      await compare(`list phases (${org})`, who, 'GET', project(PROJECT_PHASES, w.acme.project.id), project(PROJECT_PHASES, unknownId()))
      await compare(`add a phase (${org})`, who, 'POST', project(PROJECT_PHASES, w.acme.project.id), project(PROJECT_PHASES, unknownId()), phase)
      await compare(`change a phase (${org})`, who, 'PATCH', fill(PHASE, { orgId, phaseId }), fill(PHASE, { orgId, phaseId: unknownId() }), phaseChange)
      await compare(`delete a phase (${org})`, who, 'DELETE', fill(PHASE, { orgId, phaseId }), fill(PHASE, { orgId, phaseId: unknownId() }))
    }
    // "My work" and its views: under Acme's organisation as under an unknown one; under Globex's own, none of Acme's
    await compare('My work (Acme org)', who, 'GET', `${fill(MY_WORK, { orgId: w.acme.id })}?assignee=none`, `${fill(MY_WORK, { orgId: unknownId() })}?assignee=none`)
    await compare('My work views (Acme org)', who, 'GET', fill(MY_WORK_VIEWS, { orgId: w.acme.id }), fill(MY_WORK_VIEWS, { orgId: unknownId() }))
    await compare('save a My work view (Acme org)', who, 'POST', fill(MY_WORK_VIEWS, { orgId: w.acme.id }), fill(MY_WORK_VIEWS, { orgId: unknownId() }), view)
    for (const query of ['assignee=none', `assignee=${w.acme.owner.userId}`, `q=${encodeURIComponent(w.acme.project.key)}`]) {
      const mine = await call(w.target, who, 'GET', `${fill(MY_WORK, { orgId: w.globex.id })}?${query}&limit=200`)
      if (mine.status !== 200) problems.push(`My work (Globex org, ${query}) as ${who.email}: ${mine.status} ${mine.text.slice(0, 120)}`)
      const seen = leaked(mine.text, secrets)
      if (seen.length) problems.push(`My work (Globex org, ${query}) as ${who.email}: the answer holds ${seen.join(', ')}`)
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner reads the same item, view, phases and counts as before
  expect(await own()).toBe(before)
  recordRoutes('specs', [
    `GET ${ITEM_GROUPS}`,
    `PATCH ${ITEMS_BULK}`,
    `POST ${ITEM}/move`,
    `GET ${MY_WORK}`,
    `GET ${PROJECT_VIEWS}`,
    `POST ${PROJECT_VIEWS}`,
    `GET ${MY_WORK_VIEWS}`,
    `POST ${MY_WORK_VIEWS}`,
    `PATCH ${VIEW}`,
    `DELETE ${VIEW}`,
    `GET ${PROJECT_PHASES}`,
    `POST ${PROJECT_PHASES}`,
    `PATCH ${PHASE}`,
    `DELETE ${PHASE}`,
  ])
}, 240_000)

const DOC_VERSIONS = '/api/v1/orgs/:orgId/documents/:documentId/versions'
const DOC_COMPARE = '/api/v1/orgs/:orgId/documents/:documentId/compare'
const VERSION = '/api/v1/orgs/:orgId/document-versions/:versionId'
const PROJECT_VERSIONS = '/api/v1/orgs/:orgId/spec-projects/:projectId/versions'
const SPEC_RESTORE_TO = '/api/v1/orgs/:orgId/specs/:specId/restore-to'
/** The name of the version the case keeps on Acme's document; no answer to Globex may hold it. */
const VERSION_NAME = 'isolation (OPS-12): a version kept on purpose'

interface KeptVersion {
  id: string
  name: string | null
  revision: number | null
  markdownSha256: string
}

/** Acme's named version of its spec's first document (SPC-06): the one an earlier run left, else a new one. */
async function acmeVersion(w: World): Promise<KeptVersion> {
  const list = fill(DOC_VERSIONS, { orgId: w.acme.id, documentId: docOf(w.acme) })
  const found = await callOk<{ items: Array<{ id: string; name: string | null }> }>(w.target, w.acme.owner, 'GET', `${list}?named=true&limit=100`)
  const id = found.items.find((v) => v.name === VERSION_NAME)?.id ?? (await callOk<{ id: string }>(w.target, w.acme.owner, 'POST', list, CreateDocumentVersionBody.parse({ name: VERSION_NAME }))).id
  return callOk<KeptVersion>(w.target, w.acme.owner, 'GET', fill(VERSION, { orgId: w.acme.id, versionId: id }))
}

it("Globex cannot read, compare or restore Acme's versions", async () => {
  const w = await world()
  if (!w.routes.has(`GET ${DOC_VERSIONS}`)) waitsFor('SPC-06', 'version history')
  const version = await acmeVersion(w)
  const documentId = docOf(w.acme)
  const own = async () => {
    const read = await callOk<KeptVersion>(w.target, w.acme.owner, 'GET', fill(VERSION, { orgId: w.acme.id, versionId: version.id }))
    const named = await callOk<{ items: Array<{ id: string; name: string | null }> }>(w.target, w.acme.owner, 'GET', `${fill(DOC_VERSIONS, { orgId: w.acme.id, documentId })}?named=true&limit=100`)
    const spec = await callOk<{ documents: Array<{ id: string; revision: number }> }>(w.target, w.acme.owner, 'GET', `/api/v1/orgs/${w.acme.id}/specs/${w.acme.spec.id}`)
    return JSON.stringify({ version: [read.id, read.name, read.revision, read.markdownSha256], named: named.items.map((v) => [v.id, v.name]), revisions: spec.documents.map((d) => [d.id, d.revision]) })
  }
  const before = await own()
  const revision = (JSON.parse(before) as { revisions: Array<[string, number]> }).revisions.find(([id]) => id === documentId)?.[1] ?? 1
  const secrets = [...secretsOf(w.acme), VERSION_NAME]
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  // Bodies the routes accept (SPC-06's own schemas), so only the refusal can answer
  const name = CreateDocumentVersionBody.parse({ name: 'Globex was here' })
  const rename = RenameDocumentVersionBody.parse({ name: 'Globex was here' })
  const restore = RestoreVersionBody.parse({ revision })
  const at = new Date().toISOString()
  const restoreTo = (docId: string) => SpecRestoreBody.parse({ at, revisions: { [docId]: revision } })
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    // Under Acme's organisation, and under Globex's own with Acme's document, version, project and spec
    for (const orgId of [w.acme.id, w.globex.id]) {
      const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
      const unknownDoc = unknownId()
      const versions = (docId: string) => fill(DOC_VERSIONS, { orgId, documentId: docId })
      const v = (id: string) => fill(VERSION, { orgId, versionId: id })
      const unknownVersion = unknownId()
      await compare(`list (${org})`, who, 'GET', versions(documentId), versions(unknownDoc))
      await compare(`name the current state (${org})`, who, 'POST', versions(documentId), versions(unknownDoc), name)
      await compare(`read (${org})`, who, 'GET', v(version.id), v(unknownVersion))
      await compare(`download (${org})`, who, 'GET', `${v(version.id)}/download`, `${v(unknownVersion)}/download`)
      await compare(`rename (${org})`, who, 'PATCH', v(version.id), v(unknownVersion), rename)
      await compare(`restore (${org})`, who, 'POST', `${v(version.id)}/restore`, `${v(unknownVersion)}/restore`, restore)
      const cmp = (docId: string, from: string) => `${fill(DOC_COMPARE, { orgId, documentId: docId })}?from=${from}&to=current`
      await compare(`compare (${org})`, who, 'GET', cmp(documentId, version.id), cmp(unknownDoc, unknownVersion))
      await compare(`project history (${org})`, who, 'GET', fill(PROJECT_VERSIONS, { orgId, projectId: w.acme.project.id }), fill(PROJECT_VERSIONS, { orgId, projectId: unknownId() }))
      const spec = (id: string) => fill(SPEC_RESTORE_TO, { orgId, specId: id })
      const unknownSpec = unknownId()
      await compare(`preview a spec restore (${org})`, who, 'GET', `${spec(w.acme.spec.id)}?at=${encodeURIComponent(at)}`, `${spec(unknownSpec)}?at=${encodeURIComponent(at)}`)
      await compare(`restore the spec (${org})`, who, 'POST', spec(w.acme.spec.id), spec(unknownSpec), restoreTo(documentId))
    }
  }
  // Globex's owner may compare Globex's own document: Acme's version id there answers as an unused one
  const ownCompare = (from: string) => `${fill(DOC_COMPARE, { orgId: w.globex.id, documentId: docOf(w.globex) })}?from=${from}&to=current`
  await compare("compare Globex's own document with Acme's version", w.globex.owner, 'GET', ownCompare(version.id), ownCompare(unknownId()))
  expect(problems).toEqual([])
  // Positive control: Acme's owner reads the same version, named versions and revisions as before
  expect(await own()).toBe(before)
  recordRoutes('specs', [
    `GET ${DOC_VERSIONS}`,
    `POST ${DOC_VERSIONS}`,
    `GET ${DOC_COMPARE}`,
    `GET ${VERSION}`,
    `PATCH ${VERSION}`,
    `GET ${VERSION}/download`,
    `POST ${VERSION}/restore`,
    `GET ${PROJECT_VERSIONS}`,
    `GET ${SPEC_RESTORE_TO}`,
    `POST ${SPEC_RESTORE_TO}`,
  ])
}, 180_000)

const PROJECT_SETTINGS = '/api/v1/orgs/:orgId/spec-projects/:projectId/settings'
const RESCAN = '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/rescan'

it("Globex cannot read Acme's pull request links or read, change or re-scan Acme's pull request settings", async () => {
  const w = await world()
  if (!w.routes.has(`GET ${PROJECT_SETTINGS}`)) waitsFor('SPC-12', 'pull requests that follow work items')
  const { item } = await acmeItems(w)
  const settingsOf = (orgId: string, projectId: string) => fill(PROJECT_SETTINGS, { orgId, projectId })
  const own = async () => {
    const settings = await callOk<{ prSync: unknown; pullRequests: { repositories: Array<{ id: string }> } }>(w.target, w.acme.owner, 'GET', settingsOf(w.acme.id, w.acme.project.id))
    const prs = await callOk<{ items: Array<{ id: string }> }>(w.target, w.acme.owner, 'GET', `${fill(ITEM, { orgId: w.acme.id, key: item.key })}/pull-requests`)
    return JSON.stringify({ prSync: settings.prSync, repositories: settings.pullRequests.repositories.map((r) => r.id), links: prs.items.map((l) => l.id) })
  }
  const before = await own()
  const acmeConnection = (JSON.parse(before) as { repositories: string[] }).repositories[0] ?? unknownId()
  const secrets = [...secretsOf(w.acme), ITEM_TITLE]
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  // A body the route accepts (SPC-12's own schema), so only the refusal can answer
  const change = UpdateProjectSettingsBody.parse({ prSync: { commentOnPr: true, moveItems: false } })
  const unknownKey = `${w.acme.project.key}-99999999`
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    for (const orgId of [w.acme.id, w.globex.id]) {
      const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
      for (const [ref, unknownRef] of [[item.key, unknownKey], [item.id, unknownId()]] as const) {
        const at = (key: string) => `${fill(ITEM, { orgId, key })}/pull-requests`
        await compare(`pull requests ${ref === item.key ? 'by key' : 'by id'} (${org})`, who, 'GET', at(ref), at(unknownRef))
      }
      await compare(`read the settings (${org})`, who, 'GET', settingsOf(orgId, w.acme.project.id), settingsOf(orgId, unknownId()))
      await compare(`change the settings (${org})`, who, 'PATCH', settingsOf(orgId, w.acme.project.id), settingsOf(orgId, unknownId()), change)
      await compare(`re-scan (${org})`, who, 'POST', fill(RESCAN, { orgId, projectId: w.acme.project.id, repositoryId: acmeConnection }), fill(RESCAN, { orgId, projectId: unknownId(), repositoryId: unknownId() }))
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner reads the same settings, repositories and links as before
  expect(await own()).toBe(before)
  recordRoutes('specs', [`GET ${ITEM}/pull-requests`, `GET ${PROJECT_SETTINGS}`, `PATCH ${PROJECT_SETTINGS}`, `POST ${RESCAN}`])
}, 180_000)


const PROJECT_DOCS = '/api/v1/orgs/:orgId/spec-projects/:projectId/documents'
const DESIGN_DOCS = '/api/v1/orgs/:orgId/spec-projects/:projectId/design-documents'
const DOC = '/api/v1/orgs/:orgId/documents/:documentId'
const PATHS = '/api/v1/orgs/:orgId/spec-projects/:projectId/repositories/:repositoryId/paths'

const DESIGN_NAME = 'isolation-kept'
const DESIGN_TITLE = 'isolation (OPS-12): a system design document kept on purpose'

/** Acme's kept system design document (SPC-09): the one an earlier run left, else a new one. */
async function acmeDesignDoc(w: World): Promise<string> {
  const list = await callOk<{ items: Array<{ id: string; name: string }> }>(w.target, w.acme.owner, 'GET', fill(DESIGN_DOCS, { orgId: w.acme.id, projectId: w.acme.project.id }))
  const kept = list.items.find((d) => d.name === DESIGN_NAME)
  if (kept) return kept.id
  const body = CreateProjectDocBody.parse({ kind: 'system_design', name: DESIGN_NAME, title: DESIGN_TITLE, scope: 'service' })
  return (await callOk<{ id: string }>(w.target, w.acme.owner, 'POST', fill(PROJECT_DOCS, { orgId: w.acme.id, projectId: w.acme.project.id }), body)).id
}

it("Globex cannot list, make, change, read the links of or check Acme's system design documents, or search Acme's repository paths", async () => {
  const w = await world()
  if (!w.routes.has(`GET ${DESIGN_DOCS}`)) waitsFor('SPC-09', 'system design documents')
  const designId = await acmeDesignDoc(w)
  const own = async () => {
    const list = await callOk<{ items: unknown[] }>(w.target, w.acme.owner, 'GET', fill(DESIGN_DOCS, { orgId: w.acme.id, projectId: w.acme.project.id }))
    const links = await callOk<unknown>(w.target, w.acme.owner, 'GET', `${fill(DOC, { orgId: w.acme.id, documentId: designId })}/links`)
    return JSON.stringify({ list, links })
  }
  const before = await own()
  // the project's connected repository, when an earlier case connected one (its paths are the picker's)
  const settings = await callOk<{ pullRequests?: { repositories?: Array<{ id: string }> } }>(w.target, w.acme.owner, 'GET', fill(PROJECT_SETTINGS, { orgId: w.acme.id, projectId: w.acme.project.id }))
  const acmeConnection = settings.pullRequests?.repositories?.[0]?.id ?? unknownId()
  const secrets = [...secretsOf(w.acme), DESIGN_TITLE]
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  // Bodies the routes accept (SPC-09's own schemas), so only the refusal can answer
  const create = CreateProjectDocBody.parse({ kind: 'system_design', name: 'isolation-globex', title: 'Globex design', scope: 'overview' })
  const change = UpdateProjectDocBody.parse({ scope: 'module' })
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    for (const orgId of [w.acme.id, w.globex.id]) {
      const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
      const project = (projectId: string) => ({ orgId, projectId })
      const doc = (documentId: string) => fill(DOC, { orgId, documentId })
      await compare(`list design documents (${org})`, who, 'GET', fill(DESIGN_DOCS, project(w.acme.project.id)), fill(DESIGN_DOCS, project(unknownId())))
      await compare(`make a design document (${org})`, who, 'POST', fill(PROJECT_DOCS, project(w.acme.project.id)), fill(PROJECT_DOCS, project(unknownId())), create)
      await compare(`change a design document (${org})`, who, 'PATCH', doc(designId), doc(unknownId()), change)
      await compare(`read its links (${org})`, who, 'GET', `${doc(designId)}/links`, `${doc(unknownId())}/links`)
      await compare(`read its backlinks (${org})`, who, 'GET', `${doc(designId)}/backlinks`, `${doc(unknownId())}/backlinks`)
      await compare(`check its links (${org})`, who, 'POST', `${doc(designId)}/links/check`, `${doc(unknownId())}/links/check`)
      await compare(
        `search the repository's paths (${org})`,
        who,
        'GET',
        `${fill(PATHS, { orgId, projectId: w.acme.project.id, repositoryId: acmeConnection })}?q=src`,
        `${fill(PATHS, { orgId, projectId: unknownId(), repositoryId: unknownId() })}?q=src`,
      )
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner reads the same documents and links as before
  expect(await own()).toBe(before)
  recordRoutes('specs', [`GET ${DESIGN_DOCS}`, `POST ${PROJECT_DOCS}`, `PATCH ${DOC}`, `GET ${DOC}/links`, `GET ${DOC}/backlinks`, `POST ${DOC}/links/check`, `GET ${PATHS}`])
}, 180_000)

const PROJECT_ATTACHMENTS = '/api/v1/orgs/:orgId/spec-projects/:projectId/attachments'
const ATTACHMENT = '/api/v1/orgs/:orgId/attachments/:attachmentId'
const ITEM_ATTACHMENTS = '/api/v1/orgs/:orgId/work-items/:key/attachments'
const PROJECT_FEEDBACK = '/api/v1/orgs/:orgId/spec-projects/:projectId/feedback'
const FEEDBACK_ITEM = '/api/v1/orgs/:orgId/feedback/:itemId'
const FEEDBACK_ATTACHMENTS = `${FEEDBACK_ITEM}/attachments`
const FEEDBACK_ATTACHMENT = `${FEEDBACK_ATTACHMENTS}/:attachmentId`

/** The text of the files the attachments case uploads, and the names it gives them; no answer to Globex may hold them. */
const ATTACHMENT_TEXT = 'isolation (OPS-12): an attached file, read by its own organisation only\n'
const ITEM_FILE = 'isolation-ops12-item.txt'
const DOC_IMAGE = 'isolation-ops12-image.png'
const FEEDBACK_FILE = 'isolation-ops12-feedback.txt'
const FEEDBACK_TITLE = 'isolation (OPS-12): a feedback item kept on purpose'
/** A 1×1 PNG, a valid image for a document. */
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

const sha256Of = (bytes: Uint8Array) => new Bun.CryptoHasher('sha256').update(bytes).digest('hex')

type Upload = { url: string; headers: Record<string, string> }

/** PUTs `bytes` to a signed upload (PLT-17), as the browser does. */
async function putBytes(upload: Upload, bytes: Uint8Array): Promise<void> {
  const res = await fetch(upload.url, { method: 'PUT', headers: upload.headers, body: new Uint8Array(bytes), signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`the signed upload answered ${res.status}: ${(await res.text()).slice(0, 200)}`)
}

/** Polls `read` until it answers a `ready` attachment (the inspection runs as a job), up to 60 s. */
async function readyAttachment<T extends { status: string }>(what: string, read: () => Promise<T>): Promise<T> {
  const until = Date.now() + 60_000
  for (;;) {
    const a = await read()
    if (a.status === 'ready') return a
    if (a.status === 'refused' || Date.now() > until) throw new Error(`${what} is ${a.status} after 60 s`)
    await Bun.sleep(1_000)
  }
}

interface AttachmentRow {
  id: string
  name: string
  status: string
  url: string
}

/** A new attachment of Acme's owner (SPC-17) on `targetType` `targetId`, uploaded, completed and inspected. */
async function acmeAttachment(w: World, targetType: 'work_item' | 'document', targetId: string, name: string, contentType: string, bytes: Uint8Array): Promise<AttachmentRow> {
  const orgId = w.acme.id
  const made = await callOk<{ attachment: AttachmentRow; upload: Upload; objectId: string }>(
    w.target,
    w.acme.owner,
    'POST',
    fill(PROJECT_ATTACHMENTS, { orgId, projectId: w.acme.project.id }),
    { targetType, targetId, name, contentType, sizeBytes: bytes.byteLength, sha256: sha256Of(bytes) },
    201,
  )
  await putBytes(made.upload, bytes)
  await callOk(w.target, w.acme.owner, 'POST', `/api/v1/orgs/${orgId}/objects/${made.objectId}/complete`)
  // `…/info` answers the attachment once inspected (its uploader sees it before), or the refusal
  return readyAttachment(name, () => callOk<AttachmentRow>(w.target, w.acme.owner, 'GET', `${fill(ATTACHMENT, { orgId, attachmentId: made.attachment.id })}/info`))
}

interface FeedbackRow {
  id: string
  title: string
  attachments: Array<AttachmentRow & { itemId: string }>
}

/** Acme's kept feedback item (SAG-05) with a ready attachment: the one an earlier run left, else a new one. */
async function acmeFeedback(w: World): Promise<{ item: FeedbackRow; attachment: AttachmentRow }> {
  const orgId = w.acme.id
  const list = fill(PROJECT_FEEDBACK, { orgId, projectId: w.acme.project.id })
  const found = (await callOk<{ items: Array<{ id: string; title: string }> }>(w.target, w.acme.owner, 'GET', `${list}?limit=100`)).items.find((i) => i.title === FEEDBACK_TITLE)
  const itemId = found?.id ?? (await callOk<{ item: { id: string } }>(w.target, w.acme.owner, 'POST', list, { title: FEEDBACK_TITLE, body: 'Kept for the tenant-isolation suite (OPS-12).' }, 201)).item.id
  const read = async () => (await callOk<{ item: FeedbackRow }>(w.target, w.acme.owner, 'GET', fill(FEEDBACK_ITEM, { orgId, itemId }))).item
  let item = await read()
  let attachment: AttachmentRow | undefined = item.attachments.find((a) => a.name === FEEDBACK_FILE && a.status === 'ready')
  if (!attachment) {
    const bytes = new TextEncoder().encode(ATTACHMENT_TEXT)
    const made = await callOk<{ attachment: AttachmentRow; upload: Upload; objectId: string }>(w.target, w.acme.owner, 'POST', fill(FEEDBACK_ATTACHMENTS, { orgId, itemId }), { name: FEEDBACK_FILE, contentType: 'text/plain', sizeBytes: bytes.byteLength, sha256: sha256Of(bytes) }, 201)
    await putBytes(made.upload, bytes)
    await callOk(w.target, w.acme.owner, 'POST', `${fill(FEEDBACK_ATTACHMENT, { orgId, itemId, attachmentId: made.attachment.id })}/complete`)
    attachment = await readyAttachment<AttachmentRow>(FEEDBACK_FILE, async () => (await read()).attachments.find((a) => a.id === made.attachment.id) ?? { ...made.attachment, status: 'uploading' })
    item = await read()
  }
  return { item, attachment }
}

it("Globex cannot read, add or delete Acme's attachments", async () => {
  const w = await world()
  if (!w.routes.has(`POST ${PROJECT_ATTACHMENTS}`)) waitsForRoute(w.routes, /\/attachments\b/, 'SPC-17', 'attachments')
  const { item } = await acmeItems(w)
  const documentId = docOf(w.acme)
  // A file on Acme's kept work item and an image in Acme's document, new for the run (Acme's owner deletes both at the
  // end, the positive control), and a file on Acme's kept feedback item (SAG-05, which has no delete)
  const itemFile = await acmeAttachment(w, 'work_item', item.id, ITEM_FILE, 'text/plain', new TextEncoder().encode(ATTACHMENT_TEXT))
  const image = await acmeAttachment(w, 'document', documentId, DOC_IMAGE, 'image/png', PNG_1X1)
  const feedback = w.routes.has(`POST ${FEEDBACK_ATTACHMENTS}`) ? await acmeFeedback(w) : null
  const at = (orgId: string, attachmentId: string) => fill(ATTACHMENT, { orgId, attachmentId })
  try {
    const own = async () => {
      const a = w.acme.id
      const infos = await Promise.all([itemFile, image].map(async (x) => comparable(await call(w.target, w.acme.owner, 'GET', `${at(a, x.id)}/info`))))
      const listed = await callOk<{ items: Array<{ id: string }> }>(w.target, w.acme.owner, 'GET', fill(ITEM_ATTACHMENTS, { orgId: a, key: item.key }))
      const fb = feedback ? (await call(w.target, w.acme.owner, 'GET', fill(FEEDBACK_ATTACHMENT, { orgId: a, itemId: feedback.item.id, attachmentId: feedback.attachment.id }))).status : null
      return JSON.stringify({ infos, listed: listed.items.map((i) => i.id), fb })
    }
    const before = await own()
    // Acme's owner reads them (the positive control): a 302 to the file for each
    for (const x of [itemFile, image]) expect((await call(w.target, w.acme.owner, 'GET', at(w.acme.id, x.id))).status).toBe(302)
    expect(before).toContain(itemFile.id)
    if (feedback) expect(JSON.parse(before).fb).toBe(302)

    const secrets = [...secretsOf(w.acme), ITEM_FILE, DOC_IMAGE, FEEDBACK_FILE, FEEDBACK_TITLE, ATTACHMENT_TEXT.trim(), itemFile.id, image.id, ...(feedback ? [feedback.item.id, feedback.attachment.id] : [])]
    const problems: string[] = []
    const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
      const a = await call(w.target, who, method, path, body)
      const b = await call(w.target, who, method, unknownPath, body)
      if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
      else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
      const seen = leaked(`${a.text} ${a.headers.get('location') ?? ''}`, secrets)
      if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
    }
    // Bodies the routes accept (SPC-17's and SAG-05's own schemas), so only the refusal can answer
    const bytes = new TextEncoder().encode('Globex was here\n')
    const file = { name: 'globex.txt', contentType: 'text/plain', sizeBytes: bytes.byteLength, sha256: sha256Of(bytes) }
    const unknownKey = `${w.acme.project.key}-99999999`
    for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
      for (const orgId of [w.acme.id, w.globex.id]) {
        const org = orgId === w.acme.id ? 'Acme org' : 'Globex org'
        const attach = (projectId: string) => fill(PROJECT_ATTACHMENTS, { orgId, projectId })
        await compare(`attach to Acme's item (${org})`, who, 'POST', attach(w.acme.project.id), attach(unknownId()), { targetType: 'work_item', targetId: item.id, ...file })
        await compare(`put an image in Acme's document (${org})`, who, 'POST', attach(w.acme.project.id), attach(unknownId()), { targetType: 'document', targetId: documentId, ...file, name: 'globex.png', contentType: 'image/png', sizeBytes: PNG_1X1.byteLength, sha256: sha256Of(PNG_1X1) })
        for (const x of [itemFile, image]) {
          const what = x === itemFile ? "the item's file" : "the document's image"
          await compare(`read ${what} (${org})`, who, 'GET', at(orgId, x.id), at(orgId, unknownId()))
          await compare(`read ${what}'s info (${org})`, who, 'GET', `${at(orgId, x.id)}/info`, `${at(orgId, unknownId())}/info`)
          await compare(`delete ${what} (${org})`, who, 'DELETE', at(orgId, x.id), at(orgId, unknownId()))
        }
        for (const [ref, unknownRef] of [[item.key, unknownKey], [item.id, unknownId()]] as const) {
          await compare(`list the item's files by ${ref === item.key ? 'key' : 'id'} (${org})`, who, 'GET', fill(ITEM_ATTACHMENTS, { orgId, key: ref }), fill(ITEM_ATTACHMENTS, { orgId, key: unknownRef }))
        }
        if (feedback) {
          const fb = (itemId: string, attachmentId?: string) => (attachmentId ? fill(FEEDBACK_ATTACHMENT, { orgId, itemId, attachmentId }) : fill(FEEDBACK_ATTACHMENTS, { orgId, itemId }))
          await compare(`attach to Acme's feedback item (${org})`, who, 'POST', fb(feedback.item.id), fb(unknownId()), file)
          await compare(`complete Acme's feedback file (${org})`, who, 'POST', `${fb(feedback.item.id, feedback.attachment.id)}/complete`, `${fb(unknownId(), unknownId())}/complete`)
          await compare(`read Acme's feedback file (${org})`, who, 'GET', fb(feedback.item.id, feedback.attachment.id), fb(unknownId(), unknownId()))
          await compare(`read Acme's feedback file under an unknown item (${org})`, who, 'GET', fb(unknownId(), feedback.attachment.id), fb(unknownId(), unknownId()))
        }
      }
      // Globex's own project naming Acme's item or document as the target: as for one that does not exist
      const own = fill(PROJECT_ATTACHMENTS, { orgId: w.globex.id, projectId: w.globex.project.id })
      const globexFile = async (label: string, body: Record<string, unknown>, unknownBody: Record<string, unknown>) => {
        const a = await call(w.target, who, 'POST', own, body)
        const b = await call(w.target, who, 'POST', own, unknownBody)
        if (a.status < 400 || a.status === 400) problems.push(`${label} as ${who.email}: ${a.status} ${a.text.slice(0, 120)}`)
        else if (comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: ${comparable(a).slice(0, 160)} vs ${comparable(b).slice(0, 160)}`)
      }
      await globexFile("Globex's project with Acme's item as the target", { targetType: 'work_item', targetId: item.id, ...file }, { targetType: 'work_item', targetId: unknownId(), ...file })
      await globexFile("Globex's project with Acme's document as the target", { targetType: 'document', targetId: documentId, ...file, name: 'globex.png', contentType: 'image/png', sizeBytes: PNG_1X1.byteLength, sha256: sha256Of(PNG_1X1) }, { targetType: 'document', targetId: unknownId(), ...file, name: 'globex.png', contentType: 'image/png', sizeBytes: PNG_1X1.byteLength, sha256: sha256Of(PNG_1X1) })
    }
    expect(problems).toEqual([])
    // Acme's owner reads the same attachments, list and feedback file as before
    expect(await own()).toBe(before)
  } finally {
    // Positive control: Acme's owner deletes the run's two attachments, which then answer as unknown ones
    for (const x of [itemFile, image]) expect((await call(w.target, w.acme.owner, 'DELETE', at(w.acme.id, x.id))).status).toBe(204)
  }
  expect((await call(w.target, w.acme.owner, 'GET', `${at(w.acme.id, itemFile.id)}/info`)).status).toBe(404)
  recordRoutes('specs', [
    `POST ${PROJECT_ATTACHMENTS}`,
    `GET ${ATTACHMENT}`,
    `GET ${ATTACHMENT}/info`,
    `DELETE ${ATTACHMENT}`,
    `GET ${ITEM_ATTACHMENTS}`,
    ...(feedback ? [`POST ${FEEDBACK_ATTACHMENTS}`, `POST ${FEEDBACK_ATTACHMENT}/complete`, `GET ${FEEDBACK_ATTACHMENT}`] : []),
  ])
}, 240_000)

const ORG_KNOWLEDGE = '/api/v1/orgs/:orgId/knowledge'
const PROJECT_KNOWLEDGE = '/api/v1/orgs/:orgId/spec-projects/:projectId/knowledge'
const KNOWLEDGE_FILE = '/api/v1/orgs/:orgId/knowledge/:fileId'
const ITEM_KNOWLEDGE_LINKS = '/api/v1/orgs/:orgId/work-items/:key/knowledge-links'
const DOC_KNOWLEDGE_LINKS = '/api/v1/orgs/:orgId/documents/:documentId/knowledge-links'
const KNOWLEDGE_LINK = '/api/v1/orgs/:orgId/knowledge-links/:linkId'

/** The word of Acme's kept knowledge notes: a search for it under Globex finds nothing, under Acme both notes. */
const KNOWLEDGE_WORD = 'isolationwombatknowledge'
const PROJECT_NOTE = 'isolation (OPS-12) project note kept on purpose.md'
const ORG_NOTE = 'isolation (OPS-12) organisation note kept on purpose.md'
const noteText = (where: string) => `# Isolation (OPS-12)\n\nA note of ${where} kept for the tenant-isolation suite: ${KNOWLEDGE_WORD}.\n`

interface KnowledgeRow {
  id: string
  name: string
  status: string
  currentVersion: number
}

/** Acme's kept note `name` (SAG-02) in `list` (the project's or the organisation's), ready: found again or made. */
async function acmeNote(w: World, list: string, name: string, where: string): Promise<KnowledgeRow> {
  let note = (await callOk<{ items: KnowledgeRow[] }>(w.target, w.acme.owner, 'GET', `${list}?query=${encodeURIComponent('isolation (OPS-12)')}&limit=100`)).items.find((f) => f.name === name)
  note ??= (await callOk<{ file: KnowledgeRow }>(w.target, w.acme.owner, 'POST', `${list}/notes`, { name, markdown: noteText(where) }, 201)).file
  const id = note.id
  return readyAttachment(name, async () => (await callOk<{ file: KnowledgeRow }>(w.target, w.acme.owner, 'GET', fill(KNOWLEDGE_FILE, { orgId: w.acme.id, fileId: id }))).file)
}

/** The link of `fileId` on `list` (an item's or a document's knowledge links), made when missing. */
async function acmeLink(w: World, list: string, fileId: string): Promise<string> {
  const links = (await callOk<{ links: Array<{ id: string; fileId: string }> }>(w.target, w.acme.owner, 'GET', list)).links
  return links.find((l) => l.fileId === fileId)?.id ?? (await callOk<{ link: { id: string } }>(w.target, w.acme.owner, 'POST', list, { fileId }, [200, 201])).link.id
}

it("Globex cannot read Acme's knowledge files and links", async () => {
  const w = await world()
  if (!w.routes.has(`GET ${KNOWLEDGE_FILE}`)) waitsForRoute(w.routes, /\/knowledge(-links)?\b/, 'SAG-02', 'the knowledge base')
  const a = w.acme.id
  const { item } = await acmeItems(w)
  const documentId = docOf(w.acme)
  const projectNote = await acmeNote(w, fill(PROJECT_KNOWLEDGE, { orgId: a, projectId: w.acme.project.id }), PROJECT_NOTE, 'Acme Dev\'s project')
  const orgNote = await acmeNote(w, fill(ORG_KNOWLEDGE, { orgId: a }), ORG_NOTE, 'Acme Dev')
  const itemLinks = fill(ITEM_KNOWLEDGE_LINKS, { orgId: a, key: item.key })
  const docLinks = fill(DOC_KNOWLEDGE_LINKS, { orgId: a, documentId })
  const itemLink = await acmeLink(w, itemLinks, projectNote.id)
  const docLink = await acmeLink(w, docLinks, orgNote.id)
  const search = (orgId: string, projectId: string) => `${fill(PROJECT_KNOWLEDGE, { orgId, projectId })}/search?q=${KNOWLEDGE_WORD}`
  const own = async () => {
    const files = await Promise.all([projectNote, orgNote].map(async (n) => comparable(await call(w.target, w.acme.owner, 'GET', fill(KNOWLEDGE_FILE, { orgId: a, fileId: n.id })))))
    const links = await Promise.all([itemLinks, docLinks].map(async (l) => comparable(await call(w.target, w.acme.owner, 'GET', l))))
    const hits = (await callOk<{ hits: Array<{ fileId: string }> }>(w.target, w.acme.owner, 'GET', search(a, w.acme.project.id))).hits.map((h) => h.fileId).sort()
    return JSON.stringify({ files, links, hits })
  }
  const before = await own()
  // Positive control: Acme's owner finds both notes by their word (the project's and the organisation's) and downloads one
  expect(JSON.parse(before).hits).toEqual([projectNote.id, orgNote.id].sort())
  expect((await call(w.target, w.acme.owner, 'GET', `${fill(KNOWLEDGE_FILE, { orgId: a, fileId: projectNote.id })}/versions/${projectNote.currentVersion}/download`)).status).toBe(302)

  const secrets = [...secretsOf(w.acme), PROJECT_NOTE, ORG_NOTE, KNOWLEDGE_WORD, projectNote.id, orgNote.id, itemLink, docLink]
  const problems: string[] = []
  const compare = async (label: string, who: Session, method: string, path: string, unknownPath: string, body?: unknown) => {
    const x = await call(w.target, who, method, path, body)
    const y = await call(w.target, who, method, unknownPath, body)
    if (x.status < 400 || x.status === 400) problems.push(`${label} as ${who.email}: ${x.status} ${x.text.slice(0, 120)}`)
    else if (comparable(x) !== comparable(y)) problems.push(`${label} as ${who.email}: Acme's answers ${comparable(x).slice(0, 160)}, an unknown one ${comparable(y).slice(0, 160)}`)
    const seen = leaked(`${x.text} ${x.headers.get('location') ?? ''}`, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  const nothing = async (label: string, who: Session, path: string) => {
    const x = await call(w.target, who, 'GET', path)
    if (x.status !== 200) problems.push(`${label} as ${who.email}: ${x.status} ${x.text.slice(0, 120)}`)
    const seen = leaked(x.text, secrets)
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  // Bodies the routes accept (SAG-02's own schemas), so only the refusal can answer
  const bytes = new TextEncoder().encode('Globex was here\n')
  const upload = { files: [{ name: 'globex.md', contentType: 'text/markdown', sizeBytes: bytes.byteLength, sha256: sha256Of(bytes) }] }
  const note = { name: 'globex.md', markdown: 'Globex was here' }
  const unknownKey = `${w.acme.project.key}-99999999`
  for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
    // The organisation's files, under Acme's organisation: as for an organisation that does not exist
    await compare('list the organisation\'s files (Acme org)', who, 'GET', fill(ORG_KNOWLEDGE, { orgId: a }), fill(ORG_KNOWLEDGE, { orgId: unknownId() }))
    await compare('upload to the organisation (Acme org)', who, 'POST', fill(ORG_KNOWLEDGE, { orgId: a }), fill(ORG_KNOWLEDGE, { orgId: unknownId() }), upload)
    await compare('write a note for the organisation (Acme org)', who, 'POST', `${fill(ORG_KNOWLEDGE, { orgId: a })}/notes`, `${fill(ORG_KNOWLEDGE, { orgId: unknownId() })}/notes`, note)
    for (const orgId of [a, w.globex.id]) {
      const org = orgId === a ? 'Acme org' : 'Globex org'
      const project = (projectId: string) => fill(PROJECT_KNOWLEDGE, { orgId, projectId })
      await compare(`list Acme's project's files (${org})`, who, 'GET', project(w.acme.project.id), project(unknownId()))
      await compare(`upload to Acme's project (${org})`, who, 'POST', project(w.acme.project.id), project(unknownId()), upload)
      await compare(`write a note in Acme's project (${org})`, who, 'POST', `${project(w.acme.project.id)}/notes`, `${project(unknownId())}/notes`, note)
      await compare(`search Acme's project (${org})`, who, 'GET', search(orgId, w.acme.project.id), search(orgId, unknownId()))
      for (const n of [projectNote, orgNote]) {
        const what = n === projectNote ? "the project's note" : "the organisation's note"
        const file = (fileId: string) => fill(KNOWLEDGE_FILE, { orgId, fileId })
        await compare(`read ${what} (${org})`, who, 'GET', file(n.id), file(unknownId()))
        await compare(`rename ${what} (${org})`, who, 'PATCH', file(n.id), file(unknownId()), { name: 'Globex was here.md' })
        await compare(`move ${what} to Globex's project (${org})`, who, 'PATCH', file(n.id), file(unknownId()), { projectId: w.globex.project.id })
        await compare(`retry ${what} (${org})`, who, 'POST', `${file(n.id)}/retry`, `${file(unknownId())}/retry`)
        await compare(`download ${what} (${org})`, who, 'GET', `${file(n.id)}/versions/${n.currentVersion}/download`, `${file(unknownId())}/versions/${n.currentVersion}/download`)
        await compare(`delete ${what} (${org})`, who, 'DELETE', file(n.id), file(unknownId()))
      }
      for (const [ref, unknownRef] of [[item.key, unknownKey], [item.id, unknownId()]] as const) {
        const links = (key: string) => fill(ITEM_KNOWLEDGE_LINKS, { orgId, key })
        await compare(`list the item's links by ${ref === item.key ? 'key' : 'id'} (${org})`, who, 'GET', links(ref), links(unknownRef))
        await compare(`link a file to the item by ${ref === item.key ? 'key' : 'id'} (${org})`, who, 'POST', links(ref), links(unknownRef), { fileId: projectNote.id })
      }
      const docs = (id: string) => fill(DOC_KNOWLEDGE_LINKS, { orgId, documentId: id })
      await compare(`list the document's links (${org})`, who, 'GET', docs(documentId), docs(unknownId()))
      await compare(`link a file to the document (${org})`, who, 'POST', docs(documentId), docs(unknownId()), { fileId: orgNote.id })
      for (const linkId of [itemLink, docLink]) await compare(`delete a link (${org})`, who, 'DELETE', fill(KNOWLEDGE_LINK, { orgId, linkId }), fill(KNOWLEDGE_LINK, { orgId, linkId: unknownId() }))
    }
    // Under Globex's own: its lists and search hold nothing of Acme's, and Acme's file linked to Globex's own document
    // answers as a file that does not exist
    await nothing("list Globex's organisation files", who, fill(ORG_KNOWLEDGE, { orgId: w.globex.id }))
    await nothing("list Globex's project files", who, fill(PROJECT_KNOWLEDGE, { orgId: w.globex.id, projectId: w.globex.project.id }))
    await nothing("search Globex's project for Acme's word", who, search(w.globex.id, w.globex.project.id))
    const globexDoc = fill(DOC_KNOWLEDGE_LINKS, { orgId: w.globex.id, documentId: docOf(w.globex) })
    for (const n of [projectNote, orgNote]) {
      const x = await call(w.target, who, 'POST', globexDoc, { fileId: n.id })
      const y = await call(w.target, who, 'POST', globexDoc, { fileId: unknownId() })
      if (x.status < 400 || x.status === 400 || comparable(x) !== comparable(y)) problems.push(`link Acme's file to Globex's document as ${who.email}: ${comparable(x).slice(0, 160)} vs ${comparable(y).slice(0, 160)}`)
    }
  }
  expect(problems).toEqual([])
  // Positive control: Acme's owner reads the same files, links and search hits as before
  expect(await own()).toBe(before)
  recordRoutes('specs', [
    `GET ${ORG_KNOWLEDGE}`,
    `POST ${ORG_KNOWLEDGE}`,
    `POST ${ORG_KNOWLEDGE}/notes`,
    `GET ${PROJECT_KNOWLEDGE}`,
    `POST ${PROJECT_KNOWLEDGE}`,
    `POST ${PROJECT_KNOWLEDGE}/notes`,
    `GET ${PROJECT_KNOWLEDGE}/search`,
    `GET ${KNOWLEDGE_FILE}`,
    `PATCH ${KNOWLEDGE_FILE}`,
    `DELETE ${KNOWLEDGE_FILE}`,
    `POST ${KNOWLEDGE_FILE}/retry`,
    `GET ${KNOWLEDGE_FILE}/versions/:version/download`,
    `GET ${ITEM_KNOWLEDGE_LINKS}`,
    `POST ${ITEM_KNOWLEDGE_LINKS}`,
    `GET ${DOC_KNOWLEDGE_LINKS}`,
    `POST ${DOC_KNOWLEDGE_LINKS}`,
    `DELETE ${KNOWLEDGE_LINK}`,
  ])
}, 300_000)

const MCP = 'POST /mcp'
/** A project key nobody has (keys are 2 to 6 capitals), for the unknown side of a comparison. */
const UNKNOWN_PROJECT_KEY = 'QZXQZX'

type Attempt = [label: string, tool: string, acme: Record<string, unknown>, unknown: Record<string, unknown>]

/**
 * Runs each attempt with `token` on Acme's ref and on an unknown one: both must be tool errors that read the same once
 * the refs are masked, and neither may hold any of `secrets` (the refs sent are masked first: an error names them).
 */
async function sameAsUnknown(w: World, token: McpToken, who: string, attempts: Attempt[], secrets: string[], problems: string[]): Promise<void> {
  for (const [label, tool, acmeArgs, unknownArgs] of attempts) {
    const refs = [...Object.values(acmeArgs), ...Object.values(unknownArgs)].filter((v): v is string => typeof v === 'string' && v.length >= 4)
    const a = await mcpCall(w.target, token, tool, acmeArgs)
    const b = await mcpCall(w.target, token, tool, unknownArgs)
    const x = comparableTool(a, refs)
    if (a.status !== 200 || !a.isError) problems.push(`${label} (${tool}) with ${who}'s ${token.kind}: ${a.status} ${x.slice(0, 160)}`)
    else if (x !== comparableTool(b, refs)) problems.push(`${label} (${tool}) with ${who}'s ${token.kind}: Acme's answers ${x.slice(0, 160)}, an unknown one ${comparableTool(b, refs).slice(0, 160)}`)
    const seen = leaked(x, secrets)
    if (seen.length) problems.push(`${label} (${tool}) with ${who}'s ${token.kind}: the answer holds ${seen.join(', ')}`)
  }
}

/** Each call must succeed and hold none of `secrets` (lists and searches across what the token's person may open). */
async function holdsNothing(w: World, token: McpToken, who: string, calls: Array<[string, Record<string, unknown>]>, secrets: string[], problems: string[]): Promise<void> {
  for (const [tool, args] of calls) {
    const a = await mcpCall(w.target, token, tool, args)
    if (a.status !== 200 || a.isError) problems.push(`${tool} ${JSON.stringify(args)} with ${who}'s ${token.kind}: ${a.status} ${a.text.slice(0, 160)}`)
    const seen = leaked(a.text, secrets)
    if (seen.length) problems.push(`${tool} ${JSON.stringify(args)} with ${who}'s ${token.kind}: the answer holds ${seen.join(', ')}`)
  }
}

it("Globex's MCP token lists none of Acme's work items and cannot move one", async () => {
  const w = await world()
  if (!w.routes.has(MCP)) waitsForRoute(w.routes, /^(GET|POST) \/mcp\b/, 'HND-01', 'the specs MCP endpoint')
  const a = w.acme.id
  const { item } = await acmeItems(w)
  const searchItem = await acmeItem(w, SEARCH_TITLE)
  const documentId = docOf(w.acme)
  const note = w.routes.has(`GET ${KNOWLEDGE_FILE}`) ? await acmeNote(w, fill(PROJECT_KNOWLEDGE, { orgId: a, projectId: w.acme.project.id }), PROJECT_NOTE, "Acme Dev's project") : null
  const itemPath = fill(ITEM, { orgId: a, key: item.key })
  const own = async () => {
    const read = await callOk<KeptItem>(w.target, w.acme.owner, 'GET', itemPath)
    const comments = await callOk<{ items: Array<{ id: string }> }>(w.target, w.acme.owner, 'GET', `${itemPath}/comments`)
    const pending = await callOk<{ items: Array<{ id: string }> }>(w.target, w.acme.owner, 'GET', `/api/v1/orgs/${a}/documents/${documentId}/suggestions?status=pending`)
    const feedback = w.routes.has(`GET ${PROJECT_FEEDBACK}`) ? await callOk<{ items: Array<{ id: string }> }>(w.target, w.acme.owner, 'GET', `${fill(PROJECT_FEEDBACK, { orgId: a, projectId: w.acme.project.id })}?limit=100`) : { items: [] }
    return JSON.stringify({ item: [read.version, read.status, read.title], comments: comments.items.map((c) => c.id), pending: pending.items.map((s) => s.id).sort(), feedback: feedback.items.map((f) => f.id).sort() })
  }
  const before = await own()
  const tokens: McpToken[] = []
  try {
    // Positive control: Acme's owner's token reads the item and finds the search word's item
    const acmeToken = await personalMcpToken(w.target, w.acme.owner, a)
    tokens.push(acmeToken)
    const seen = await mcpCall(w.target, acmeToken, 'get_work_item', { item: item.key })
    expect([seen.isError, seen.text.includes(ITEM_TITLE)]).toEqual([false, true])
    // (items are indexed by a job after the change, so a new one is found within seconds)
    let found = false
    for (let i = 0; i < 20 && !found; i++) {
      found = (await mcpCall(w.target, acmeToken, 'search_specs', { query: SEARCH_WORD })).text.includes(searchItem.key)
      if (!found) await Bun.sleep(2_000)
    }
    expect(found).toBe(true)

    const secrets = [...secretsOf(w.acme), ITEM_TITLE, WAITED_TITLE, ITEM_COMMENT, SEARCH_TITLE, ...(note ? [PROJECT_NOTE, KNOWLEDGE_WORD, note.id] : [])]
    const unknownKey = `${w.acme.project.key}-99999999`
    const attempts: Attempt[] = [
      ['read the item by key', 'get_work_item', { item: item.key }, { item: unknownKey }],
      ['read the item by id', 'get_work_item', { item: item.id }, { item: unknownId() }],
      ["read the item in Acme's organisation", 'get_work_item', { item: item.key, organisation: w.acme.slug }, { item: unknownKey, organisation: 'unknown-isolation-org' }],
      ["list Acme's project's items by key", 'list_work_items', { project: w.acme.project.key, assignee: 'anyone' }, { project: UNKNOWN_PROJECT_KEY, assignee: 'anyone' }],
      ["list Acme's project's items by id", 'list_work_items', { project: w.acme.project.id, assignee: 'anyone' }, { project: unknownId(), assignee: 'anyone' }],
      ["list the items of Acme's organisation", 'list_work_items', { organisation: w.acme.slug, assignee: 'anyone' }, { organisation: 'unknown-isolation-org', assignee: 'anyone' }],
      ['move the item to in progress', 'update_work_item_status', { item: item.key, status: 'in_progress', takeOver: true }, { item: unknownKey, status: 'in_progress', takeOver: true }],
      ['block the item', 'update_work_item_status', { item: item.key, status: 'blocked', note: 'Globex was here' }, { item: unknownKey, status: 'blocked', note: 'Globex was here' }],
      ['comment on the item', 'add_comment', { item: item.key, body: 'Globex was here' }, { item: unknownKey, body: 'Globex was here' }],
      ['link a pull request to the item', 'link_pull_request', { item: item.key, url: 'https://github.com/globex-dev/secret-repo/pull/1' }, { item: unknownKey, url: 'https://github.com/globex-dev/secret-repo/pull/1' }],
      ["list Acme's project's documents", 'list_spec_documents', { project: w.acme.project.key }, { project: UNKNOWN_PROJECT_KEY }],
      ["read Acme's document", 'read_spec_document', { document: documentId }, { document: unknownId() }],
      ["suggest a change to Acme's document", 'suggest_spec_change', { document: documentId, kind: 'insert', quote: { exact: 'Requirements' }, text: 'Globex was here', note: 'Globex was here' }, { document: unknownId(), kind: 'insert', quote: { exact: 'Requirements' }, text: 'Globex was here', note: 'Globex was here' }],
      ["search Acme's project", 'search_specs', { project: w.acme.project.key, query: SEARCH_WORD }, { project: UNKNOWN_PROJECT_KEY, query: SEARCH_WORD }],
      ["list Acme's project's feedback themes", 'list_feedback_themes', { project: w.acme.project.key }, { project: UNKNOWN_PROJECT_KEY }],
      ["send feedback to Acme's project", 'submit_feedback', { project: w.acme.project.key, title: 'Globex was here', body: 'Globex was here' }, { project: UNKNOWN_PROJECT_KEY, title: 'Globex was here', body: 'Globex was here' }],
      ...(note
        ? ([
            ["search Acme's project's knowledge", 'search_knowledge', { project: w.acme.project.key, query: KNOWLEDGE_WORD }, { project: UNKNOWN_PROJECT_KEY, query: KNOWLEDGE_WORD }],
            ["read Acme's knowledge file", 'read_knowledge_file', { fileId: note.id }, { fileId: unknownId() }],
          ] as Attempt[])
        : []),
    ]
    const lists: Array<[string, Record<string, unknown>]> = [
      ['whoami', {}],
      ['list_projects', {}],
      ['list_work_items', { assignee: 'anyone' }],
      ['search_specs', { query: SEARCH_WORD }],
      ['search_specs', { query: 'isolation' }],
      ...(note ? ([['search_knowledge', { query: KNOWLEDGE_WORD }]] as Array<[string, Record<string, unknown>]>) : []),
    ]
    const problems: string[] = []
    for (const who of [w.globex.owner, w.globex.member]) {
      // Both kinds of token a coding agent holds: a personal API token made in Globex, and an OAuth token
      const theirs = [await personalMcpToken(w.target, who, w.globex.id), await oauthMcpToken(w.target, who)]
      tokens.push(...theirs)
      for (const token of theirs) {
        await sameAsUnknown(w, token, who.email, attempts, secrets, problems)
        await holdsNothing(w, token, who.email, lists, secrets, problems)
      }
    }
    expect(problems).toEqual([])
    // Acme's item, its comments, the document's pending suggestions and the feedback inbox are as they were
    expect(await own()).toBe(before)
  } finally {
    for (const t of tokens) await t.revoke().catch(() => {})
  }
  recordRoutes('specs', [MCP])
}, 300_000)

const PRIVATE_PROJECT = { key: 'ISOP', name: 'isolation (OPS-12) private project' }
const PRIVATE_ITEM = 'isolation (OPS-12): an item of a private project'

/** Acme's kept private project (no role for Acme's viewer) and its kept item: found again or made. */
async function acmePrivateItem(w: World): Promise<{ projectId: string; key: string; id: string }> {
  const base = `/api/v1/orgs/${w.acme.id}`
  let project = (await listAll<{ id: string; key: string; visibility?: string }>(w.target, w.acme.owner, `${base}/spec-projects`)).find((p) => p.key === PRIVATE_PROJECT.key)
  project ??= await callOk<{ id: string; key: string }>(w.target, w.acme.owner, 'POST', `${base}/spec-projects`, { name: PRIVATE_PROJECT.name, key: PRIVATE_PROJECT.key, visibility: 'private' }, 201)
  const list = fill(PROJECT_ITEMS, { orgId: w.acme.id, projectId: project.id })
  const found = (await callOk<{ items: Array<{ key: string; id?: string; title: string }> }>(w.target, w.acme.owner, 'GET', `${list}?limit=100`)).items.find((i) => i.title === PRIVATE_ITEM)
  const key = found?.key ?? (await callOk<{ key: string }>(w.target, w.acme.owner, 'POST', list, CreateWorkItemBody.parse({ title: PRIVATE_ITEM }))).key
  const read = await callOk<{ id: string; key: string }>(w.target, w.acme.owner, 'GET', fill(ITEM, { orgId: w.acme.id, key }))
  return { projectId: project.id, key: read.key, id: read.id }
}

it("an MCP token of an Acme person reaches none of Acme's projects that person has no role in", async () => {
  const w = await world()
  if (!w.routes.has(MCP)) waitsForRoute(w.routes, /^(GET|POST) \/mcp\b/, 'HND-01', 'the specs MCP endpoint')
  // HND-06's OAuth tokens and HND-04's personal tokens act as their person; no token is narrower than one project
  // (SAG-09's chat token is the person's too), so a project is out of a token's reach exactly when it is out of its
  // person's: Acme's viewer has no role in Acme's private project ISOP
  const a = w.acme.id
  const priv = await acmePrivateItem(w)
  const { item } = await acmeItems(w)
  const viewer = w.acme.viewer
  const privatePath = `/api/v1/orgs/${a}/spec-projects/${priv.projectId}`
  // The viewer has no role there: the REST answer is the unknown project's (the precondition)
  expect(comparable(await call(w.target, viewer, 'GET', privatePath))).toBe(comparable(await call(w.target, viewer, 'GET', `/api/v1/orgs/${a}/spec-projects/${unknownId()}`)))
  const tokens: McpToken[] = []
  try {
    const owner = await personalMcpToken(w.target, w.acme.owner, a)
    tokens.push(owner)
    // Positive control: Acme's owner's token reads the private item
    const ownerSees = await mcpCall(w.target, owner, 'get_work_item', { item: priv.key })
    expect([ownerSees.isError, ownerSees.text.includes(PRIVATE_ITEM)]).toEqual([false, true])
    const problems: string[] = []
    const secrets = [PRIVATE_PROJECT.name, PRIVATE_ITEM, priv.projectId, priv.id]
    const unknownKey = `${PRIVATE_PROJECT.key}-99999999`
    for (const token of [await personalMcpToken(w.target, viewer, a, ['specs:read']), await oauthMcpToken(w.target, viewer, ['specs:read'])]) {
      tokens.push(token)
      // …and the viewer's token reads the item of Acme's project they may open
      const sees = await mcpCall(w.target, token, 'get_work_item', { item: item.key })
      if (sees.isError || !sees.text.includes(ITEM_TITLE)) problems.push(`the viewer's ${token.kind} cannot read ${item.key}: ${sees.text.slice(0, 160)}`)
      await sameAsUnknown(w, token, viewer.email, [
        ['read the private item by key', 'get_work_item', { item: priv.key }, { item: unknownKey }],
        ['read the private item by id', 'get_work_item', { item: priv.id }, { item: unknownId() }],
        ['list the private project by key', 'list_work_items', { project: PRIVATE_PROJECT.key, assignee: 'anyone' }, { project: UNKNOWN_PROJECT_KEY, assignee: 'anyone' }],
        ['list the private project by id', 'list_work_items', { project: priv.projectId, assignee: 'anyone' }, { project: unknownId(), assignee: 'anyone' }],
        ["list the private project's documents", 'list_spec_documents', { project: PRIVATE_PROJECT.key }, { project: UNKNOWN_PROJECT_KEY }],
        ['search the private project', 'search_specs', { project: PRIVATE_PROJECT.key, query: 'isolation' }, { project: UNKNOWN_PROJECT_KEY, query: 'isolation' }],
      ], secrets, problems)
      await holdsNothing(w, token, viewer.email, [['list_projects', {}], ['list_work_items', { assignee: 'anyone' }], ['search_specs', { query: 'private project' }]], secrets, problems)
    }
    expect(problems).toEqual([])
  } finally {
    for (const t of tokens) await t.revoke().catch(() => {})
  }
  recordRoutes('specs', [MCP])
}, 180_000)

/** A person in both organisations (Acme's viewer, Globex's editor), made by the seeds locally. */
const BOTH = { email: 'both@isolation.test', name: 'Bo Both (isolation)' }

it("a personal API token reaches only the organisation it was made in, though its person is in another", async () => {
  const w = await world()
  if (!w.routes.has(MCP)) waitsForRoute(w.routes, /^(GET|POST) \/mcp\b/, 'HND-01', 'the specs MCP endpoint')
  if (!w.target.local) skipCase('the person in both organisations is made by the seeds locally (staging: OPS-12 M3)')
  await ensureLocalMember(w.target, w.acme.slug, BOTH.email, BOTH.name, 'viewer')
  const both = await ensureLocalMember(w.target, w.globex.slug, BOTH.email, BOTH.name, 'editor')
  const { item } = await acmeItems(w)
  const tokens: McpToken[] = []
  try {
    const inAcme = await personalMcpToken(w.target, both, w.acme.id, ['specs:read'])
    const inGlobex = await personalMcpToken(w.target, both, w.globex.id, ['specs:read', 'specs:write'])
    tokens.push(inAcme, inGlobex)
    // Positive control: the person's token made in Acme reads Acme's item
    const sees = await mcpCall(w.target, inAcme, 'get_work_item', { item: item.key })
    expect([sees.isError, sees.text.includes(ITEM_TITLE)]).toEqual([false, true])
    const problems: string[] = []
    const secrets = [w.acme.id, w.acme.name, w.acme.project.id, w.acme.project.name, ITEM_TITLE, item.id]
    // whoami of the token made in Globex lists Globex only
    const me = await mcpCall(w.target, inGlobex, 'whoami', {})
    const orgs = ((me.structured?.organisations ?? []) as Array<{ slug: string }>).map((o) => o.slug)
    if (JSON.stringify(orgs) !== JSON.stringify([w.globex.slug])) problems.push(`whoami lists ${orgs.join(', ')}`)
    const unknownKey = `${w.acme.project.key}-99999999`
    await sameAsUnknown(w, inGlobex, BOTH.email, [
      ["read Acme's item by key", 'get_work_item', { item: item.key }, { item: unknownKey }],
      ["read Acme's item by id", 'get_work_item', { item: item.id }, { item: unknownId() }],
      ["read Acme's item in Acme's organisation", 'get_work_item', { item: item.key, organisation: w.acme.slug }, { item: unknownKey, organisation: 'unknown-isolation-org' }],
      ["list Acme's project", 'list_work_items', { project: w.acme.project.key, assignee: 'anyone' }, { project: UNKNOWN_PROJECT_KEY, assignee: 'anyone' }],
      ["comment on Acme's item", 'add_comment', { item: item.key, body: 'from the other organisation' }, { item: unknownKey, body: 'from the other organisation' }],
    ], secrets, problems)
    await holdsNothing(w, inGlobex, BOTH.email, [['list_projects', {}], ['list_work_items', { assignee: 'anyone' }], ['search_specs', { query: 'isolation' }]], secrets, problems)
    expect(problems).toEqual([])
  } finally {
    for (const t of tokens) await t.revoke().catch(() => {})
  }
  recordRoutes('specs', [MCP])
}, 180_000)
