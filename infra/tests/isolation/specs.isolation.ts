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
 * Waits for its issue (each case skips while no route of the feature is in the route table, and fails once one is, so
 * it gets written): attachments SPC-17, knowledge
 * SAG-02, the MCP endpoint HND-01, and project-scoped MCP tokens HND-06 (with HND-01, where they
 * are used).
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
import { recordRoutes, suiteCases, waitsFor, waitsForRoute } from './helpers/cases.ts'
import { call, callOk, callStream, comparable, socketOutcome, unknownId, type Session } from './helpers/http.ts'
import { leaked, secretsOf, world, type OrgSide, type World } from './helpers/world.ts'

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

const PENDING: Array<[string, RegExp, string, string]> = [
  ["Globex cannot read Acme's attachments", /\/attachments\b/, 'SPC-17', 'attachments'],
  ["Globex cannot read Acme's knowledge files and links", /\/knowledge(-links)?\b/, 'SAG-02', 'the knowledge base'],
  ["Globex's MCP token lists none of Acme's work items and cannot move one", /^(GET|POST) \/mcp\b/, 'HND-01', 'the specs MCP endpoint'],
]

for (const [name, pattern, id, what] of PENDING) {
  it(name, async () => {
    const w = await world()
    waitsForRoute(w.routes, pattern, id, what)
  })
}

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

// An MCP token is used at /mcp: the project-scoped tokens (HND-06) are checked once the endpoint they reach (HND-01)
// is there too, and the case must be written once both are
it('an MCP token scoped to one Acme project cannot reach another Acme project', async () => {
  const w = await world()
  if (![...w.routes].some((r) => /^(GET|POST) \/mcp\b/.test(r))) waitsFor('HND-01', 'the specs MCP endpoint, where an MCP token is used')
  waitsForRoute(w.routes, /\/api\/v1\/oauth\/(authorize|register)\b/, 'HND-06', 'OAuth tokens for MCP clients')
})
