/**
 * DOC-7 on PostgreSQL: the agent and the folders of the specification, over the Specs MCP server with a turn's real token, and the
 * person's **Create** through the real route.
 *
 * - `read_spec_index` answers the index as people read it, one folder of it, and the headings; for somebody with a part of the project
 *   their part, without numbers and without anything of the rest.
 * - `propose_structure`: one card with folders, parts and planned specs. Nothing is made before Create, which makes all of it once, as
 *   the person; a card that waited while the project changed still does what is left of it.
 * - Refused, each with what to do instead: a part in two folders, a document of a spec, a feature, a spec that is there already or is
 *   planned twice, a part of another project, nothing to change, somebody who may not edit, the kill switch.
 * - `propose_document` with `folder` puts the new spec or document there, also into folders that Create makes first.
 *
 * No name of a folder or planned spec is in a log line. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { AgentChatProposal } from '@nexgile/platform-client'
import { BASE, type Person, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { readRulesOf } from '../../../../test/helpers/skills-read.ts'
import { setFullDepth } from '../../../../test/helpers/full-depth.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { areaWorld, OURS, SECRET, traces, type AreaWorld } from '../../areas/__tests__/world.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { createProject, createSpec, deleteSpec, putMember } from '../../store.ts'

setDefaultTimeout(60_000)

interface ToolResult {
  isError?: boolean
  // biome-ignore lint/suspicious/noExplicitAny: each test reads the fields of its own tool
  structuredContent?: any
  content: Array<{ type: string; text?: string }>
}
interface Turn {
  chatId: string
  messageId: string
  token: string
}

const ReadSpecIndexOutput = SPECS_MCP_TOOLS.read_spec_index.output
let s: AreaWorld
let off: WorldApp
const tokens: string[] = []
/** In the names and descriptions of this file, and in no log line. */
const MARKER = 'Quittenbaum'

beforeAll(async () => {
  s = await areaWorld()
  await ensureInternalAgentClient(s.w.t.db)
  const killed = new FlagService({ env: 'test', source: staticFlagSource(new Map([['specs.folders', { enabled: false }]])), logger: s.w.deps.logger })
  await killed.start()
  off = s.w.app({ deps: { flags: killed } })
}, 180_000)
afterAll(async () => {
  const logs = [...s.w.lines, ...off.lines].join('\n')
  await s?.w.close()
  expect(logs).not.toContain(MARKER)
  expect(tokens.filter((t) => logs.includes(t))).toEqual([])
}, 60_000)
beforeEach(() => {
  s.w.clock.now += 61_000
})

// ---- helpers ----

const by = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inOrg = <T>(fn: Parameters<typeof s.w.t.db.withOrg<T>>[1]) => s.w.t.db.withOrg(s.A, fn, { userId: s.P.lead.userId })

let keys = 0
interface Shop {
  projectId: string
  key: string
  specs: Record<string, { id: string; slug: string; documents: string[] }>
  goals: string
  feature: string
}
async function aShop(titles: readonly string[] = ['Refunds', 'Cards', 'Search']): Promise<Shop> {
  const n = ++keys
  const key = `G${String.fromCharCode(65 + n)}`
  return inOrg(async (tx) => {
    const project = await createProject(tx, s.sctx, by(s.P.lead), { name: `Agent folders ${n}`, key, visibility: 'private', description: null })
    await putMember(tx, s.sctx, by(s.P.lead), project.id, s.P.whole.userId, 'editor')
    const specs: Shop['specs'] = {}
    for (const title of titles) {
      const made = await createSpec(tx, s.sctx, by(s.P.lead), project.id, { name: title, type: 'feature', flow: 'requirements-first' })
      specs[title] = { id: made.spec.id, slug: made.spec.slug, documents: made.documents.map((d) => d.id) }
    }
    const goals = (await createProjectDoc(tx, s.sctx, by(s.P.lead), project.id, { kind: 'steering', name: 'our-goals', title: 'Goals' })).id
    const feature = (await createProjectDoc(tx, s.sctx, by(s.P.lead), project.id, { kind: 'feature', name: 'checkout', title: 'Checkout' })).id
    return { projectId: project.id, key, specs, goals, feature }
  })
}

/** A chat of `who` with an answer streaming, its token, and the project's skills held as read. */
async function turnOf(who: Person, projectId: string): Promise<Turn> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await s.w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${s.A}, ${projectId}, ${who.userId})`
  await s.w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${s.A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(s.w.t.db, { userId: who.userId, orgId: s.A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(s.w.clock.now), turn: { chatId, messageId } })
  tokens.push(issued.accessToken)
  await readRulesOf(s.w.t, messageId)
  return { chatId, messageId, token: issued.accessToken }
}
async function tool(turn: Turn, name: string, args: Record<string, unknown>, via: Pick<WorldApp, 'fetch'> = s.w): Promise<ToolResult> {
  const client = new Client({ name: 'nexgile-specs-agent', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => via.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${turn.token}` } } }))
  try {
    return (await client.callTool({ name, arguments: args })) as ToolResult
  } finally {
    await client.close()
  }
}
const said = (r: ToolResult): string => r.content.map((c) => c.text ?? '').join('')
const refusal = (r: ToolResult): string => (r.isError ? `${r.structuredContent.code}: ${r.structuredContent.message}` : `not refused: ${said(r)}`)
const structure = (turn: Turn, folders: unknown[], via?: Pick<WorldApp, 'fetch'>) => tool(turn, 'propose_structure', { summary: 'How the shop is divided', folders }, via)
const proposalsOf = async (turn: Turn): Promise<AgentChatProposal[]> =>
  ((await s.w.t.admin`select proposals from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ proposals: unknown[] }>)[0]!.proposals.map((p) => AgentChatProposal.parse(p))
const finish = (turn: Turn) => s.w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'Here is how I would divide it.' where id = ${turn.messageId}`
const create = (who: Person, turn: Turn, proposalId: string, via: Pick<WorldApp, 'call'> = s.w) => via.call(who, 'POST', s.org(`/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`), { proposalId })
/** The index as the agent reads it, without the documents that every project starts with. */
async function index(shop: Shop, who = s.P.whole, args: Record<string, unknown> = {}): Promise<string[]> {
  const read = await tool(await turnOf(who, shop.projectId), 'read_spec_index', { project: shop.key, ...args })
  expect(refusal(read)).toStartWith('not refused')
  const { folders, parts } = ReadSpecIndexOutput.parse(read.structuredContent)
  const pathOf = new Map(folders.map((f) => [f.id, f.path.join(' / ')]))
  return [...folders.map((f) => `${f.number} ${f.path.join(' / ')}/`), ...parts.filter((p) => p.kind === 'spec' || p.name === 'our-goals').map((p) => `${p.number || '-'} ${p.title}${p.folder ? ` in ${pathOf.get(p.folder)}` : ''}`)].sort()
}

// ---- the tests ----

describe('propose_structure and Create', () => {
  test('one card makes the folders, puts the parts in and starts the planned specs, as the person, once', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    const res = await structure(turn, [
      { path: ['Foundations'], description: `What holds for all of the ${MARKER} shop`, parts: [shop.goals] },
      { path: ['Shop', 'Payments'], parts: [shop.specs.Refunds!.slug, shop.specs.Cards!.id], specs: [{ title: `Paying by ${MARKER}`, about: `A buyer pays with a ${MARKER}.` }, { title: 'Rounding is wrong', type: 'bugfix' }] },
    ])
    expect(refusal(res)).toStartWith('not refused')
    SPECS_MCP_TOOLS.propose_structure.output.parse(res.structuredContent)
    // it is told what is in no folder still, and nothing is made before the person says so
    expect(said(res)).toContain('"Search"')
    expect(await index(shop)).toEqual(['- Cards', '- Goals', '- Refunds', '- Search'])

    const [card] = await proposalsOf(turn)
    if (card?.kind !== 'structure') throw new Error('no structure')
    // the folder above one that is named comes with it
    expect(card.folders.map((f) => [f.name, f.parent, f.there, f.entries.map((e) => e.title), f.specs.map((x) => [x.title, x.type, x.flow])])).toEqual([
      ['Foundations', null, false, ['Goals'], []],
      ['Shop', null, false, [], []],
      ['Payments', 1, false, ['Refunds', 'Cards'], [[`Paying by ${MARKER}`, 'feature', null], ['Rounding is wrong', 'bugfix', null]]],
    ])

    await finish(turn)
    const done = await create(s.P.whole, turn, card.id)
    expect([done.status, done.text.slice(0, 300)]).toEqual([200, expect.any(String)])
    const after = await index(shop)
    expect(after).toEqual(['- Search', '1 Foundations/', '1.1 Goals in Foundations', '2 Shop/', '2.1 Shop / Payments/', '2.1.1 Refunds in Shop / Payments', '2.1.2 Cards in Shop / Payments', `2.1.3 Paying by ${MARKER} in Shop / Payments`, '2.1.4 Rounding is wrong in Shop / Payments'])

    const [applied] = (await proposalsOf(turn)).map((p) => p.applied?.structure)
    expect([applied?.folders, applied?.placed, applied?.specs.map((x) => x.title)]).toEqual([3, 3, [`Paying by ${MARKER}`, 'Rounding is wrong']])
    // the planned spec begins with what it is about, made by the person
    const [doc] = (await s.w.t.admin`select d.markdown, d.kind, sp.created_by from spec_documents d join specs sp on sp.id = d.spec_id where d.id = ${applied!.specs[0]!.documentId}`) as Array<{ markdown: string; kind: string; created_by: string }>
    expect([doc!.kind, doc!.created_by, doc!.markdown.includes(`A buyer pays with a ${MARKER}.`)]).toEqual(['requirements', s.P.whole.userId, true])

    // a second press changes nothing
    const again = await create(s.P.whole, turn, card.id)
    expect(again.status).toBeLessThan(500)
    expect(await index(shop)).toEqual(after)
  })

  test('folders that are there are used, in any case; a second call replaces the first; what is in place keeps it', async () => {
    const shop = await aShop()
    const first = await turnOf(s.P.whole, shop.projectId)
    await structure(first, [{ path: ['Payments'], parts: [shop.specs.Refunds!.slug, shop.specs.Cards!.slug] }])
    await finish(first)
    expect((await create(s.P.whole, first, (await proposalsOf(first))[0]!.id)).status).toBe(200)

    const turn = await turnOf(s.P.whole, shop.projectId)
    await structure(turn, [{ path: ['Money'], parts: [shop.specs.Search!.slug] }])
    const better = await structure(turn, [{ path: ['PAYMENTS'], parts: [shop.specs.Cards!.slug, shop.specs.Search!.slug] }])
    expect(said(better)).toContain('1 of the parts is in its folder already')
    const cards = await proposalsOf(turn)
    expect(cards.map((c) => c.kind === 'structure' && c.folders.map((f) => [f.name, f.there, f.entries.map((e) => e.title)]))).toEqual([[['Payments', true, ['Search']]]])
    await finish(turn)
    expect((await create(s.P.whole, turn, cards[0]!.id)).status).toBe(200)
    expect(await index(shop)).toEqual(['- Goals', '1 Payments/', '1.1 Refunds in Payments', '1.2 Cards in Payments', '1.3 Search in Payments'])

    // so already
    expect(refusal(await structure(await turnOf(s.P.whole, shop.projectId), [{ path: ['payments'], parts: [shop.specs.Search!.slug] }]))).toContain('nothing would change')
  })

  test('a card that waited does what is left of it: a deleted spec is left out, a planned one that somebody made is put in', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    await structure(turn, [{ path: ['Payments'], parts: [shop.specs.Refunds!.slug, shop.specs.Cards!.slug], specs: [{ title: 'Gift cards' }] }])
    await finish(turn)
    await inOrg(async (tx) => {
      await deleteSpec(tx, s.sctx, by(s.P.lead), shop.specs.Refunds!.id)
      await createSpec(tx, s.sctx, by(s.P.lead), shop.projectId, { name: 'Gift cards', type: 'feature', flow: 'design-first' })
    })
    expect((await create(s.P.whole, turn, (await proposalsOf(turn))[0]!.id)).status).toBe(200)
    expect(await index(shop)).toEqual(['- Goals', '- Search', '1 Payments/', '1.1 Cards in Payments', '1.2 Gift cards in Payments'])
  })

  test('what cannot be is refused with what to do instead, and proposes nothing', async () => {
    const shop = await aShop()
    const other = await aShop(['Elsewhere'])
    const turn = await turnOf(s.P.whole, shop.projectId)
    const refused = async (folders: unknown[]) => refusal(await structure(turn, folders))
    const { Refunds: refunds, Cards: cards } = shop.specs
    expect(await refused([{ path: ['A'], parts: [refunds!.slug] }, { path: ['B'], parts: [refunds!.id] }])).toMatch(/^invalid_input: .*"Refunds" goes into "A" already/)
    expect(await refused([{ path: ['A'], parts: [refunds!.documents[0]] }])).toContain(`name ${refunds!.slug}`)
    expect(await refused([{ path: ['A'], parts: [shop.feature] }])).toContain('is a feature document, which has a place of its own')
    expect(await refused([{ path: ['A'], specs: [{ title: 'cards' }] }])).toContain(`the project has the spec ${cards!.slug} already`)
    expect(await refused([{ path: ['A'], specs: [{ title: 'Vouchers' }] }, { path: ['B'], specs: [{ title: 'vouchers' }] }])).toContain('is planned in "A" already')
    expect(await refused([{ path: ['A'], specs: [{ title: '?!' }] }])).toContain('needs a title with letters or digits')
    for (const ref of [other.specs.Elsewhere!.slug, other.specs.Elsewhere!.id, other.goals, Bun.randomUUIDv7(), 'nothing-of-the-kind']) expect(await refused([{ path: ['A'], parts: [ref] }])).toStartWith('not_found')
    expect(await refused([{ path: ['A', 'B', 'C', 'D', 'E', 'F'] }])).toStartWith('invalid_input')
    expect(await refused([{ path: ['A / B'] }])).not.toStartWith('forbidden')
    expect(await refused([])).toStartWith('invalid_input')
    expect((await proposalsOf(turn)).filter((p) => p.kind !== 'structure')).toEqual([])
  })

  test('only somebody who may edit: a viewer is refused, and so is a person who lost the right before Create', async () => {
    const shop = await aShop()
    await inOrg((tx) => putMember(tx, s.sctx, by(s.P.lead), shop.projectId, s.P.nora.userId, 'viewer'))
    expect(refusal(await structure(await turnOf(s.P.nora, shop.projectId), [{ path: ['A'] }]))).toStartWith('forbidden')

    await inOrg((tx) => putMember(tx, s.sctx, by(s.P.lead), shop.projectId, s.P.nora.userId, 'editor'))
    const turn = await turnOf(s.P.nora, shop.projectId)
    expect(refusal(await structure(turn, [{ path: ['A'], parts: [shop.goals] }]))).toStartWith('not refused')
    await finish(turn)
    await inOrg((tx) => putMember(tx, s.sctx, by(s.P.lead), shop.projectId, s.P.nora.userId, 'viewer'))
    expect((await create(s.P.nora, turn, (await proposalsOf(turn))[0]!.id)).status).toBe(403)
    expect(await index(shop)).toEqual(['- Cards', '- Goals', '- Refunds', '- Search'])
  })
})

describe('propose_document with a folder', () => {
  const document = (turn: Turn, args: Record<string, unknown>, via?: Pick<WorldApp, 'fetch'>) => tool(turn, 'propose_document', { summary: 'What is missing', markdown: '## Overview\n\nWhat a buyer needs.\n', ...args }, via)

  test('the new spec or document is in its folder, and Create makes the folders that are not there', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    const spec = await document(turn, { type: 'spec', title: 'Instalments', flow: 'design-first', folder: ['Shop', 'Payments'] })
    expect(refusal(spec)).toStartWith('not refused')
    expect(said(spec)).toContain('Its folder "Shop / Payments" is not there yet: Create makes it.')
    const design = await document(turn, { type: 'system_design', title: 'Ledger', scope: 'service', folder: ['shop'] })
    expect(refusal(design)).toStartWith('not refused')
    expect(refusal(await document(turn, { type: 'feature', title: 'Wish list', folder: ['Shop'] }))).toStartWith('invalid_input: folder:')
    await finish(turn)
    const cards = await proposalsOf(turn)
    expect(cards.map((c) => c.kind === 'document' && c.folder)).toEqual([['Shop', 'Payments'], ['shop']])
    for (const card of cards) expect((await create(s.P.whole, turn, card.id)).status).toBe(200)
    expect(await index(shop)).toEqual(['- Cards', '- Goals', '- Refunds', '- Search', '1 Shop/', '1.1 Shop / Payments/', '1.1.1 Instalments in Shop / Payments'])
    const read = ReadSpecIndexOutput.parse((await tool(await turnOf(s.P.whole, shop.projectId), 'read_spec_index', { project: shop.key })).structuredContent)
    expect(read.parts.find((p) => p.title === 'Ledger')).toMatchObject({ kind: 'system_design', number: '1.2' })
  })

  test('a spec that the structure plans and a card writes is on that card alone, and Create makes each once', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    expect(refusal(await structure(turn, [{ path: ['Money'], specs: [{ title: 'Instalments' }, { title: 'Vouchers' }] }]))).toStartWith('not refused')
    expect(refusal(await document(turn, { type: 'spec', title: 'Instalments' }))).toStartWith('not refused')
    await finish(turn)
    const cards = await proposalsOf(turn)
    expect(cards.map((c) => (c.kind === 'structure' ? c.folders.map((f) => f.specs.map((x) => x.title)) : c.kind === 'document' && c.folder))).toEqual([[['Vouchers']], ['Money']])
    for (const card of cards) expect((await create(s.P.whole, turn, card.id)).status).toBe(200)
    expect((await index(shop)).filter((l) => l.startsWith('1'))).toEqual(['1 Money/', '1.1 Vouchers in Money', '1.2 Instalments in Money'])
  })

  test('documents proposed without a folder: the answer says so, and one structure puts their cards in folders by their ids', async () => {
    const shop = await aShop()
    // DPH-7: where features have one page each, a project without folders is asked for none
    await setFullDepth(s.w, true, s.A)
    expect(said(await document(await turnOf(s.P.whole, shop.projectId), { type: 'spec', title: 'Refunds' }))).not.toContain('It has no folder yet')
    await setFullDepth(s.w, false, s.A)
    const turn = await turnOf(s.P.whole, shop.projectId)
    const spec = await document(turn, { type: 'spec', title: 'Instalments' })
    expect(said(spec)).toContain('It has no folder yet')
    await document(turn, { type: 'product', title: 'Prices' })
    expect(said(await document(turn, { type: 'feature', title: 'Wish list' }))).not.toContain('It has no folder yet')
    await document(turn, { type: 'system_design', title: 'Ledger', scope: 'service' })
    // a folder for one part of the same name is no folder
    expect(refusal(await structure(turn, [{ path: ['Money', 'instalments'], parts: ['p1'] }]))).toContain('put "Instalments" into "Money" itself')
    expect(refusal(await structure(turn, [{ path: ['Vouchers'], specs: [{ title: 'Vouchers' }] }]))).toContain('A folder holds several parts')
    expect(refusal(await document(turn, { type: 'spec', title: 'Vouchers', folder: ['Money', 'Vouchers'] }))).toContain('put it into "Money"')
    // twice, a feature, and a card that is not there
    expect(refusal(await structure(turn, [{ path: ['A'], parts: ['p1'] }, { path: ['B'], parts: ['p1'] }]))).toContain('goes into "A" already')
    expect(refusal(await structure(turn, [{ path: ['A'], parts: ['p3'] }]))).toContain('is a feature document')
    expect(refusal(await structure(turn, [{ path: ['A'], parts: ['p9'] }]))).toContain('no card p9 now')
    const divided = await structure(turn, [{ path: ['Foundations'], parts: ['p2'] }, { path: ['Money'], parts: ['p1', shop.specs.Cards!.slug] }])
    expect(refusal(divided)).toStartWith('not refused')
    expect(said(divided)).toContain('The 2 new documents you named go into their folder')
    expect(said(divided)).toContain('Proposed in this answer and in no folder: p4 "Ledger".')
    await finish(turn)
    const cards = await proposalsOf(turn)
    // in the order of the folders, as they are created one after the other
    expect(cards.map((c) => [c.id, c.kind === 'document' ? (c.folder ?? null) : c.kind])).toEqual([['p2', ['Foundations']], ['p1', ['Money']], ['p3', null], ['p4', null], ['p5', 'structure']])
    // as Create all does: the structure, then the documents
    for (const id of ['p5', 'p1', 'p2', 'p4']) expect((await create(s.P.whole, turn, id)).status).toBe(200)
    expect((await index(shop)).filter((l) => /^[1-9]/.test(l))).toEqual(['1 Foundations/', '2 Money/', '2.1 Cards in Money', '2.2 Instalments in Money'])
    const read = ReadSpecIndexOutput.parse((await tool(await turnOf(s.P.whole, shop.projectId), 'read_spec_index', { project: shop.key })).structuredContent)
    expect(read.parts.find((p) => p.title === 'Prices')).toMatchObject({ kind: 'product', number: '1.1' })
    await setFullDepth(s.w, true, s.A)
  })

  test('a new spec whose name the project has since is refused, not made a second time', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    expect(refusal(await document(turn, { type: 'spec', title: 'Instalments' }))).toStartWith('not refused')
    await finish(turn)
    const later = await turnOf(s.P.whole, shop.projectId)
    expect(refusal(await structure(later, [{ path: ['Money'], specs: [{ title: 'Instalments' }] }]))).toStartWith('not refused')
    await finish(later)
    expect((await create(s.P.whole, later, 'p1')).status).toBe(200)
    const [card] = await proposalsOf(turn)
    const res = await create(s.P.whole, turn, card!.id)
    expect([res.status, res.body.error.code, res.body.error.details]).toEqual([409, 'conflict', { reason: 'spec_exists' }])
    expect((await index(shop)).filter((l) => l.includes('Instalments'))).toEqual(['1.1 Instalments in Money'])
  })

  test('a second structure replaces the first, and the agent is told what is lost with it', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    expect(refusal(await document(turn, { type: 'steering', title: 'Tech' }))).toStartWith('not refused')
    await structure(turn, [
      { path: ['Money'], parts: [shop.specs.Refunds!.slug], specs: [{ title: 'Instalments' }, { title: 'Vouchers' }] },
      { path: ['Money', 'Reports'], specs: [{ title: 'Monthly report' }] },
    ])
    const second = await structure(turn, [{ path: ['Foundations'], parts: ['p1'] }, { path: ['Money'], specs: [{ title: 'Vouchers' }] }])
    expect(said(second)).toContain('It replaces the structure that this answer proposed before, and leaves out what that one had: the new spec "Instalments" in "Money", "Refunds" in "Money", the new spec "Monthly report" in "Reports".')
    const third = await structure(turn, [
      { path: ['Foundations'], parts: ['p1'] },
      { path: ['Money'], parts: [shop.specs.Refunds!.slug], specs: [{ title: 'Instalments' }, { title: 'Vouchers' }] },
      { path: ['Money', 'Reports'], specs: [{ title: 'Monthly report' }] },
    ])
    expect(said(third)).not.toContain('It replaces')
    expect((await proposalsOf(turn)).filter((c) => c.kind === 'structure')).toHaveLength(1)
  })

  test('a card that goes into no folder is named for what it is, not as something that is not in the project', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    expect(refusal(await document(turn, { type: 'feature', title: 'Cart' }))).toStartWith('not refused')
    expect(refusal(await document(turn, { type: 'steering', title: 'Tech' }))).toStartWith('not refused')
    const feature = refusal(await structure(turn, [{ path: ['Money'], parts: ['p1'] }]))
    expect(feature).toStartWith('invalid_input')
    expect(feature).toContain('p1 ("Cart") is a feature document, which has a place of its own in the product. Leave it out. The cards that can go into folders: p2 "Tech".')
    expect(refusal(await structure(turn, [{ path: ['Money'], parts: ['p9'] }]))).toContain('this answer has no card p9 now')
  })

  test('while the folders are turned off, the folder is left out and the document is made all the same', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    expect(refusal(await document(turn, { type: 'product', title: 'Prices', folder: ['Shop'] }, off))).toStartWith('not refused')
    expect((await proposalsOf(turn)).map((c) => c.kind === 'document' && c.folder)).toEqual([undefined])
    expect(refusal(await structure(turn, [{ path: ['A'] }], off))).toStartWith('feature_disabled')
    expect(refusal(await tool(turn, 'read_spec_index', { project: shop.key }, off))).toStartWith('feature_disabled')
  })
})

describe('read_spec_index', () => {
  test('one folder of it, the headings on request, and what is not there', async () => {
    const shop = await aShop()
    const turn = await turnOf(s.P.whole, shop.projectId)
    await structure(turn, [{ path: ['Shop', 'Payments'], description: 'Money in and out', parts: [shop.specs.Refunds!.slug] }, { path: ['Shop'], parts: [shop.specs.Search!.slug] }, { path: ['Else'], parts: [shop.specs.Cards!.slug] }])
    await finish(turn)
    expect((await create(s.P.whole, turn, (await proposalsOf(turn))[0]!.id)).status).toBe(200)

    const reader = await turnOf(s.P.whole, shop.projectId)
    const all = await tool(reader, 'read_spec_index', { project: shop.key })
    expect(said(all)).toContain('2 Else/')
    // what a folder holds itself comes before the folders in it
    expect(said(all)).toMatch(/1\.2 Payments\/ \(Money in and out\) \[folder [0-9a-f-]{36}\]/)
    expect(said(all)).toContain('In no folder:')
    const shopFolder = ReadSpecIndexOutput.parse(all.structuredContent).folders.find((f) => f.path.length === 1 && f.path[0] === 'Shop')!
    const one = ReadSpecIndexOutput.parse((await tool(reader, 'read_spec_index', { project: shop.key, folder: shopFolder.id, headings: true })).structuredContent)
    expect([one.folders.map((f) => f.number), one.parts.map((p) => `${p.number} ${p.title}`)]).toEqual([['1', '1.2'], ['1.1 Search', '1.2.1 Refunds']])
    expect(one.parts[0]!.documents.find((d) => d.kind === 'requirements')!.headings!.length).toBeGreaterThan(1)
    expect(refusal(await tool(reader, 'read_spec_index', { project: shop.key, folder: Bun.randomUUIDv7() }))).toStartWith('not_found')
  })

  test('a supplier reads their part: no numbers, no descriptions, nothing of the rest', async () => {
    const lead = await turnOf(s.P.lead, s.project.id)
    expect(refusal(await structure(lead, [{ path: ['Delivery'], description: `How ${SECRET} delivers`, parts: [s.shipping.slug] }, { path: [`Prices ${SECRET}`], parts: [s.pricing.slug, s.loose.slug] }]))).toStartWith('not refused')
    await finish(lead)
    expect((await create(s.P.lead, lead, (await proposalsOf(lead))[0]!.id)).status).toBe(200)
    const read = await tool(await turnOf(s.P.sue, s.project.id), 'read_spec_index', { project: 'SHOP', headings: true })
    expect(refusal(read)).toStartWith('not refused')
    const seen = ReadSpecIndexOutput.parse(read.structuredContent)
    expect([seen.numbered, seen.folders.map((f) => [f.number, f.path, f.description])]).toEqual([false, [['', ['Delivery'], null]]])
    expect(JSON.stringify(seen)).toContain(OURS)
    expect(traces(s, JSON.stringify(read))).toEqual([])
    // and proposes no structure of the whole: the tool is not theirs
    expect(refusal(await structure(await turnOf(s.P.sue, s.project.id), [{ path: ['Mine'] }]))).toStartWith('forbidden')
  })
})
