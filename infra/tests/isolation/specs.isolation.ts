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
 *
 * Waits for its issue (each case skips while no route of the feature is in the route table, and fails once one is, so
 * it gets written): comments SPC-05, suggestions SPC-04, versions SPC-06, work items SPC-10, search SPC-14,
 * attachments SPC-17, knowledge SAG-02, agent chats SAG-09, the MCP endpoint HND-01 and project-scoped MCP tokens HND-06.
 */
import { expect } from 'bun:test'
import { SPECS_COLLAB_CLOSE_CODES } from '@nexgile/platform-client'
import { recordRoutes, suiteCases, waitsForRoute } from './helpers/cases.ts'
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

const PENDING: Array<[string, RegExp, string, string]> = [
  ["Globex cannot read or write Acme's comments", /\/comment(-thread)?s\b/, 'SPC-05', 'threaded comments'],
  ["Globex cannot read, make or decide Acme's suggestions", /\/suggestions\b/, 'SPC-04', 'tracked suggestions'],
  ["Globex cannot read, compare or restore Acme's versions", /\/documents\/:documentId\/versions\b|\/document-versions\//, 'SPC-06', 'version history'],
  ["Globex cannot read or change Acme's work items", /\/work-items\b/, 'SPC-10', 'work items'],
  ["Globex's search finds nothing of Acme's documents, comments or work items", /\/specs-search\b/, 'SPC-14', 'search across specs'],
  ["Globex cannot read Acme's attachments", /\/attachments\b/, 'SPC-17', 'attachments'],
  ["Globex cannot read Acme's knowledge files and links", /\/knowledge(-links)?\b/, 'SAG-02', 'the knowledge base'],
  ["Globex cannot read or post to Acme's agent chats", /\/agent-chats\b/, 'SAG-09', 'agent chats'],
  ["Globex's MCP token lists none of Acme's work items and cannot move one", /^(GET|POST) \/mcp\b/, 'HND-01', 'the specs MCP endpoint'],
  ['an MCP token scoped to one Acme project cannot reach another Acme project', /\/api\/v1\/oauth\/(authorize|register)\b/, 'HND-06', 'OAuth tokens for MCP clients'],
]

for (const [name, pattern, id, what] of PENDING) {
  it(name, async () => {
    const w = await world()
    waitsForRoute(w.routes, pattern, id, what)
  })
}
