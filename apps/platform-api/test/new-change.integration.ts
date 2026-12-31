/**
 * HLP-2 on PostgreSQL: the one card of a new change, from the agent's tool to the page.
 *
 * - `propose_document` with `change` stores the card and makes nothing: the name, the kind, the folder, the template and why, or the
 *   spec that is about it already. It needs no writing rules, since it writes nothing.
 * - It refuses what is no such card (another type, a text, a spec of another project), a name that people would take for a page that is
 *   there, and a person who may not make the change.
 * - The button makes the spec as the person, with what they changed on the card; or opens the one that is there and makes nothing.
 *   A second press, a page of that name made meanwhile, and a page deleted meanwhile are refused, and nothing is made.
 * - What the prompt says of it comes from the project's own copy of the skill Get started.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type { AgentChatProposal, ApplyAgentChatProposalBody } from '@nexgile/platform-client'
import { builtinSkillOf } from '@nexgile/spec-model/skills/builtin'
import { FlagService, staticFlagSource } from '../src/flags/flags.ts'
import { ensureInternalAgentClient, issueInternalAgentToken } from '../src/modules/oauth/internal-agent.ts'
import { isAboutNewChange, newChangeLines } from '../src/specs/agent-chat/new-change.ts'
import { taskReads } from '../src/specs/agent-chat/workflow-caps.ts'
import { createProject, createSpec, DEFAULT_SPECS_LIMITS, putMember, type SpecsContext } from '../src/specs/store.ts'
import { addMember, BASE, orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from './helpers/two-orgs.ts'

setDefaultTimeout(60_000)

interface ToolResult {
  isError?: boolean
  structuredContent?: { code?: string; message?: string; proposal?: { id: string; kind: string } }
  content: Array<{ type: string; text?: string }>
}
type Card = Extract<AgentChatProposal, { kind: 'document' }>

let w: OrgsWorld
let c: TwoOrgContext
let app: WorldApp
let flags: FlagService
let sctx: SpecsContext
let A = ''
const P = {} as Record<'owner' | 'editor' | 'commenter' | 'viewer' | 'outsider', Person>
const shop = { id: '', key: 'SHOP' }
const till = { id: '', key: 'TILL' }
const flagRows = staticFlagSource()
/** Specs in full depth, or as before; `null` for what it is by default. */
const setDepth = async (isOn: boolean | null) => {
  if (isOn === null) flagRows.rows.delete('specs.full_depth')
  else flagRows.rows.set('specs.full_depth', isOn ? { enabled: true, percent: 100 } : { enabled: false })
  await flags.refresh()
}
const setFlag = async (key: string, isOn: boolean) => {
  if (isOn) flagRows.rows.delete(key)
  else flagRows.rows.set(key, { enabled: false })
  await flags.refresh()
}
const person = (who: Person) => ({ userId: who.userId, source: 'person' as const })
const inA = <T>(who: Person, fn: Parameters<typeof w.t.db.withOrg<T>>[1]) => w.t.db.withOrg(A, fn, { userId: who.userId })

beforeAll(async () => {
  w = await orgsWorld()
  flags = new FlagService({ env: 'test', source: flagRows, logger: w.deps.logger, refreshMs: 60_000 })
  await flags.start()
  app = w.app({ deps: { flags } })
  c = await twoOrgs(w, 'chg')
  A = c.orgA.id
  Object.assign(P, { owner: c.members.A.owner, editor: c.members.A.editor, commenter: await app.signIn('chg-commenter@acme.test'), viewer: c.members.A.viewer, outsider: c.members.B.owner })
  await addMember(w, A, P.commenter, 'editor')
  await ensureInternalAgentClient(w.t.db)
  sctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
  await inA(P.owner, async (tx) => {
    for (const p of [shop, till]) {
      p.id = (await createProject(tx, sctx, person(P.owner), { name: p.key, key: p.key, description: 'HLP-2', visibility: 'private' })).id
      for (const role of ['editor', 'commenter', 'viewer'] as const) await putMember(tx, sctx, person(P.owner), p.id, P[role].userId, role)
    }
  })
}, 120_000)

afterAll(async () => {
  await flags?.stop()
  await w?.close()
}, 60_000)

// ── helpers ─────────────────────────────────────────────────────────────────

interface Turn {
  chatId: string
  messageId: string
  token: string
}

/** An answer to a new change that is being written in a chat of `who`, and its token. The project's writing rules were not read. */
async function turnOf(who: Person, projectId = shop.id): Promise<Turn> {
  const [chatId, messageId] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()]
  await w.t.admin`insert into spec_agent_chats (id, org_id, project_id, user_id) values (${chatId}, ${A}, ${projectId}, ${who.userId})`
  await w.t.admin`
    insert into spec_agent_chat_messages (id, org_id, chat_id, role, text, status, skill_reads, created_at)
    values (${Bun.randomUUIDv7()}, ${A}, ${chatId}, 'person', 'I want to change something.', 'done', ${taskReads('new_change')}::text::jsonb, now() - interval '1 second')`
  await w.t.admin`insert into spec_agent_chat_messages (id, org_id, chat_id, role, status, max_cost_usd) values (${messageId}, ${A}, ${chatId}, 'agent', 'streaming', 0.5)`
  const issued = await issueInternalAgentToken(w.t.db, { userId: who.userId, orgId: A, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(w.clock.now), turn: { chatId, messageId } })
  return { chatId, messageId, token: issued.accessToken }
}

async function proposed(turn: Turn, args: Record<string, unknown>): Promise<ToolResult> {
  const client = new Client({ name: 'hlp-2-test', version: '1' })
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { fetch: (url, init) => app.fetch(String(url), init), requestInit: { headers: { Authorization: `Bearer ${turn.token}` } } }))
  try {
    return (await client.callTool({ name: 'propose_document', arguments: args })) as ToolResult
  } finally {
    await client.close()
  }
}

const WHY = 'It is something new: you say what customers should find.'
const change = (title: string, over: Record<string, unknown> = {}, of: Record<string, unknown> = {}) => ({ type: 'spec', title, markdown: '', summary: `A page for ${title}`, change: { why: WHY, ...of }, ...over })
const refusal = ({ isError, structuredContent }: ToolResult) => (isError ? [structuredContent!.code, structuredContent!.message] : null)
const cardsOf = async (turn: Turn) => ((await w.t.admin`select proposals from spec_agent_chat_messages where id = ${turn.messageId}`) as Array<{ proposals: Card[] }>)[0]!.proposals
const finished = (turn: Turn) => w.t.admin`update spec_agent_chat_messages set status = 'done', text = 'My proposal.' where id = ${turn.messageId}`
const agree = (who: Person, turn: Turn, body: Partial<ApplyAgentChatProposalBody> = {}, orgId = A) => app.call(who, 'POST', `/api/v1/orgs/${orgId}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId: 'p1', ...body })
/** The answer with this one card, ended, so that the person can press its button. */
async function card(who: Person, args: Record<string, unknown>, projectId = shop.id): Promise<Turn> {
  const turn = await turnOf(who, projectId)
  expect(refusal(await proposed(turn, args))).toBeNull()
  await finished(turn)
  return turn
}
const specs = async (projectId = shop.id) =>
  (await w.t.admin`
    select s.slug, s.title, s.type, s.workflow ->> 'flow' as flow, s.created_by as "by",
      (select f.name from spec_folder_items i join spec_folders f on f.id = i.folder_id where i.spec_id = s.id) as folder,
      (select d.markdown from spec_documents d where d.spec_id = s.id and d.kind in ('requirements', 'bugfix') and d.deleted_at is null) as text
    from specs s where s.project_id = ${projectId} and s.deleted_at is null order by s.created_at, s.id`) as Array<{ slug: string; title: string; type: string; flow: string; by: string; folder: string | null; text: string }>
const madeSpec = (name: string, projectId = shop.id) => inA(P.owner, (tx) => createSpec(tx, sctx, person(P.owner), projectId, { name, type: 'feature' })).then((made) => made.spec)
/** Everything a proposal must leave alone. */
const everything = async () => (await w.t.admin`select (select count(*) from specs) as specs, (select count(*) from spec_documents) as documents, (select count(*) from spec_folders) as folders, (select count(*) from spec_suggestions) as suggestions, (select count(*) from work_items) as items`)[0]

// ── the card ────────────────────────────────────────────────────────────────

describe("the agent's choice as a card", () => {
  test('a new page with its name, kind, folder, template and why; nothing is made, and no writing rules are asked for', async () => {
    const before = await everything()
    const turn = await turnOf(P.editor)
    const out = await proposed(turn, change('Saved basket', { flow: 'quick', folder: ['Checkout', 'Basket'] }, { template: 'data_migration' }))
    expect(refusal(out)).toBeNull()
    expect(out.structuredContent!.proposal).toEqual({ id: 'p1', kind: 'document' })
    expect(out.content.map((part) => part.text).join('')).toContain('Nothing has changed yet. Its folder "Checkout / Basket" is not there yet: Create makes it.')
    expect(await cardsOf(turn)).toEqual([
      { id: 'p1', kind: 'document', documentType: 'spec', title: 'Saved basket', name: null, scope: null, specType: 'feature', flow: 'quick', folder: ['Checkout', 'Basket'], markdown: '', summary: 'A page for Saved basket', change: { why: WHY, template: 'data_migration', existing: null }, applied: null },
    ] as never)
    // one card: the later one is the corrected one. A bug has a flow and a text of its own, whatever was sent
    const again = await proposed(turn, change('The total is wrong', { specType: 'bugfix', flow: 'quick' }, { template: 'ai_feature' }))
    expect(again.content.map((part) => part.text).join('')).not.toContain('It has no folder yet')
    expect(await cardsOf(turn)).toEqual([expect.objectContaining({ id: 'p2', title: 'The total is wrong', specType: 'bugfix', flow: null, change: { why: WHY, template: null, existing: null } })])
    // the usual way of a feature when the agent says none
    await proposed(turn, change('Pay by invoice'))
    expect((await cardsOf(turn))[0]).toMatchObject({ id: 'p3', specType: 'feature', flow: 'requirements-first', change: { template: null } })
    expect(await everything()).toEqual(before)
  })

  test('what is no card of a new change is refused, says why, and is not kept', async () => {
    const elsewhere = await madeSpec('Cash drawer', till.id)
    const gone = await madeSpec('Loyalty points')
    await w.t.admin`update specs set deleted_at = now() where id = ${gone.id}`
    const before = await everything()
    const turn = await turnOf(P.editor)
    // in full depth a feature is one too
    await setDepth(false)
    for (const [args, code, says] of [
      [change('Basket', { type: 'feature' }), 'invalid_input', 'a new change is a spec'],
      [change('Basket', { type: 'note' }), 'invalid_input', 'a new change is a spec'],
      [change('Basket', { markdown: '## Introduction\n\nA basket.\n' }), 'invalid_input', 'The person agrees to the card first'],
      [change('***'), 'invalid_input', 'a title with letters or digits'],
      [change('x', {}, { existing: 'no-such-page' }), 'not_found', 'no spec "no-such-page"'],
      [change('x', {}, { existing: elsewhere.slug }), 'not_found', 'no spec'],
      [change('x', {}, { existing: elsewhere.id }), 'not_found', 'no spec'],
      [change('x', {}, { existing: gone.id }), 'not_found', 'no spec'],
      [change('Basket', {}, { why: ' ' }), 'invalid_input', 'why'],
      [change('Basket', {}, { why: 'a'.repeat(401) }), 'invalid_input', 'why'],
      [change('Basket', {}, { template: 'invoice' }), 'invalid_input', 'template'],
    ] as const) {
      const [got, message] = refusal(await proposed(turn, args)) ?? []
      expect([args, got]).toEqual([args, code])
      expect(message).toContain(says)
    }
    await setDepth(true)
    expect(refusal(await proposed(turn, change('Basket', { type: 'note' })))).toEqual(['invalid_input', expect.stringContaining('a new change is a spec, or a feature.')])
    await setDepth(null)
    expect(await cardsOf(turn)).toEqual([])
    expect(await everything()).toEqual(before)
  })

  test('a name that people would take for a page that is there is refused, and leads to that page; the page is offered instead', async () => {
    const there = await madeSpec('Order history')
    const turn = await turnOf(P.editor)
    for (const name of ['Order history', 'Orders history', 'The history of orders', 'order HISTORY!']) {
      const [code, message] = refusal(await proposed(turn, change(name))) ?? []
      expect([name, code]).toEqual([name, 'invalid_input'])
      expect(message).toContain(`the spec "Order history" (${there.slug}) already`)
      expect(message).toContain(`change.existing "${there.slug}"`)
    }
    // the project next to it has none
    expect(refusal(await proposed(await turnOf(P.editor, till.id), change('Order history')))).toBeNull()
    for (const existing of [there.slug, there.id]) {
      expect(refusal(await proposed(turn, change('whatever it is called', { folder: ['Nowhere'] }, { existing, template: 'ai_feature' })))).toBeNull()
      expect(await cardsOf(turn)).toEqual([expect.objectContaining({ title: 'Order history', specType: 'feature', flow: 'requirements-first', change: { why: WHY, template: null, existing: { specId: there.id, slug: there.slug } } })])
      expect((await cardsOf(turn))[0]).not.toHaveProperty('folder')
    }
  })

  test("the person's role decides", async () => {
    const there = await madeSpec('Delivery dates')
    for (const [who, name, mine, theirs] of [[P.viewer, 'viewer', 'forbidden', 'forbidden'], [P.commenter, 'commenter', 'forbidden', null], [P.editor, 'editor', null, null]] as const) {
      const turn = await turnOf(who)
      expect([name, refusal(await proposed(turn, change('Gift wrap')))?.[0] ?? null]).toEqual([name, mine])
      expect([name, refusal(await proposed(turn, change('x', {}, { existing: there.slug })))?.[0] ?? null]).toEqual([name, theirs])
    }
  })
})

// ── the button ──────────────────────────────────────────────────────────────

describe('the person agrees', () => {
  test('the page is made as that person, in its folder, with its title only; a second press makes no second one', async () => {
    const turn = await card(P.editor, change('Shared basket', { folder: ['Checkout', 'Basket'] }))
    const [one, two] = await Promise.all([agree(P.editor, turn), agree(P.editor, turn)])
    expect([one.status, two.status].sort()).toEqual([200, 409])
    const { proposal } = (one.status === 200 ? one : two).body as { proposal: Card }
    const made = (await specs()).filter((s) => s.title === 'Shared basket')
    expect(made).toEqual([{ slug: 'shared-basket', title: 'Shared basket', type: 'feature', flow: 'requirements-first', by: P.editor.userId, folder: 'Basket', text: '# Requirements Document: Shared basket\n' }])
    expect(proposal.applied!.created).toMatchObject({ type: 'spec', specSlug: 'shared-basket' })
    const [doc] = (await w.t.admin`select id from spec_documents where spec_id = ${proposal.applied!.created!.specId} and kind = 'requirements'`) as Array<{ id: string }>
    expect(proposal.applied!.created!.id).toBe(doc!.id)
    expect(proposal.applied!.suggestionIds).toEqual([])
  })

  test('a bug gets a bug report, a template its own text, and one that is turned off since the usual page', async () => {
    expect((await agree(P.editor, await card(P.editor, change('The total is lost', { specType: 'bugfix' })))).status).toBe(200)
    expect((await agree(P.editor, await card(P.editor, change('Move the old orders', {}, { template: 'data_migration' })))).status).toBe(200)
    const off = await card(P.editor, change('Move the old invoices', {}, { template: 'data_migration' }))
    await setFlag('specs.data_migration', false)
    expect((await agree(P.editor, off)).status).toBe(200)
    await setFlag('specs.data_migration', true)
    const [bug, move, usual] = (await specs()).slice(-3)
    expect(bug).toMatchObject({ title: 'The total is lost', type: 'bugfix', flow: 'bugfix' })
    expect(bug!.text.trim().split('\n')).toHaveLength(1)
    expect(move!.text.length).toBeGreaterThan(500)
    expect(usual!.text).toBe('# Requirements Document: Move the old invoices\n')
  })

  test('what the person changed on the card is what is made, and the card says so from then on', async () => {
    const turn = await card(P.editor, change('Find the basket', { folder: ['Checkout'] }))
    const as = { title: '  Basket on every device ', specType: 'feature', flow: 'quick', folder: null, template: null } as const
    const answer = await agree(P.editor, turn, { change: as })
    expect(answer.status).toBe(200)
    expect((await specs()).at(-1)).toMatchObject({ title: 'Basket on every device', type: 'feature', flow: 'quick', folder: null })
    const [kept] = await cardsOf(turn)
    expect(kept).toMatchObject({ title: 'Basket on every device', flow: 'quick', change: { why: WHY, template: null, existing: null } })
    expect(kept).not.toHaveProperty('folder')
    // a feature that is a bug after all has no flow and no template of a feature
    const bug = await card(P.editor, change('Umlauts at the sign-in', {}, { template: 'ai_feature' }))
    expect((await agree(P.editor, bug, { change: { title: 'Umlauts at the sign-in', specType: 'bugfix', flow: 'quick', folder: ['Account'], template: 'ai_feature' } })).status).toBe(200)
    expect((await specs()).at(-1)).toMatchObject({ type: 'bugfix', flow: 'bugfix', folder: 'Account' })
    expect((await cardsOf(bug))[0]).toMatchObject({ specType: 'bugfix', flow: null, folder: ['Account'], change: { template: null } })
  })

  test('a change that is no card is refused, and the card stays as it was', async () => {
    const as = { title: 'Gift cards', specType: 'feature' as const, flow: 'quick' as const, folder: null, template: null }
    const turn = await card(P.editor, change('Gift cards'))
    const before = await everything()
    for (const wrong of [{ ...as, title: ' ' }, { ...as, title: 'a\nb' }, { ...as, title: 'a'.repeat(201) }, { ...as, folder: [] }, { ...as, folder: ['a', 'b', 'c', 'd', 'e', 'f'] }, { ...as, template: 'invoice' }, { ...as, specType: 'epic' }, { ...as, more: 1 }]) {
      expect([wrong, (await agree(P.editor, turn, { change: wrong as never })).status]).toEqual([wrong, 400])
    }
    // the card of a page that is there has nothing to change, nor has a proposal of another kind
    const there = await madeSpec('Returns')
    const existing = await card(P.editor, change('x', {}, { existing: there.slug }))
    const usual = await turnOf(P.editor)
    await w.t.admin`update spec_agent_chat_messages set status = 'done', proposals = ${JSON.stringify([{ id: 'p1', kind: 'rename', summary: 's', target: { type: 'spec', id: there.id, label: 'Returns' }, title: 'Send back', applied: null }])}::text::jsonb where id = ${usual.messageId}`
    for (const other of [existing, usual]) expect((await agree(P.editor, other, { change: as })).status).toBe(400)
    expect((await cardsOf(turn))[0]).toMatchObject({ title: 'Gift cards', flow: 'requirements-first', applied: null })
    expect(await everything()).toEqual({ ...(before as object), specs: String(Number((before as { specs: string }).specs) + 1), documents: expect.anything() } as never)
  })

  test('a page that is there opens, and nothing is made; one that was deleted meanwhile is refused', async () => {
    const there = await madeSpec('Newsletter')
    const [turn, late] = [await card(P.commenter, change('x', {}, { existing: there.slug })), await card(P.editor, change('x', {}, { existing: there.slug }))]
    const before = await everything()
    const answer = await agree(P.commenter, turn)
    expect(answer.status).toBe(200)
    expect((answer.body as { proposal: Card }).proposal.applied!.created).toMatchObject({ type: 'spec', specId: there.id, specSlug: there.slug })
    expect(await everything()).toEqual(before)
    await w.t.admin`update specs set deleted_at = now() where id = ${there.id}`
    const refused = await agree(P.editor, late)
    expect([refused.status, refused.body.error]).toMatchObject([409, { code: 'conflict', details: { reason: 'spec_gone' } }])
    expect((await cardsOf(late))[0]!.applied).toBeNull()
  })

  test('two people with the same idea: the second one is told of the page that is there, also when the names differ a little', async () => {
    const [first, second] = [await card(P.editor, change('Wish list')), await card(P.owner, change('Wish lists'))]
    expect((await agree(P.editor, first)).status).toBe(200)
    const before = await everything()
    const refused = await agree(P.owner, second)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'spec_exists', slug: 'wish-list', title: 'Wish list' }])
    expect(await everything()).toEqual(before)
    // another name, and it goes on from the same card
    expect((await agree(P.owner, second, { change: { title: 'Gift list for a wedding', specType: 'feature', flow: 'requirements-first', folder: null, template: null } })).status).toBe(200)
  })

  test("nobody else presses it, and a role that was taken away meanwhile counts", async () => {
    const turn = await card(P.editor, change('Express checkout'))
    for (const [who, orgId] of [[P.owner, A], [P.viewer, A], [P.outsider, A], [P.outsider, c.orgB.id]] as const) expect((await agree(who, turn, {}, orgId)).status).toBe(404)
    await inA(P.owner, (tx) => putMember(tx, sctx, person(P.owner), shop.id, P.editor.userId, 'viewer'))
    expect((await agree(P.editor, turn)).status).toBe(403)
    await inA(P.owner, (tx) => putMember(tx, sctx, person(P.owner), shop.id, P.editor.userId, 'editor'))
    expect((await specs()).some((s) => s.title === 'Express checkout')).toBe(false)
    expect((await agree(P.editor, turn)).status).toBe(200)
  })
})

// ── the prompt ──────────────────────────────────────────────────────────────

describe('what the agent is told', () => {
  const lines = (over: { agreed?: boolean; canAsk?: boolean; onePage?: boolean } = {}) => inA(P.editor, (tx) => newChangeLines(tx, shop.id, { agreed: false, canAsk: true, onePage: false, ...over })).then((told) => told.lines.join('\n'))

  test("the section of the project's own copy of Get started; the shipped one while the copy has none or is gone", async () => {
    const shipped = await lines()
    expect(shipped).toContain('answer with the one card of propose_document, and with nothing else')
    expect(shipped).toContain('**2. Choose the kind from what they say.**')
    expect(shipped).not.toContain('## 1. Read what the project has')
    expect(shipped).not.toContain('## Say what you did')
    const own = (markdown: string | null) => w.t.admin`update spec_documents set markdown = coalesce(${markdown}, markdown), deleted_at = ${markdown === null ? new Date() : null} where project_id = ${shop.id} and skill_source = 'builtin/get-started'`
    const text = builtinSkillOf('builtin/get-started')!.markdown
    await own(text.replace(/## A new change[\s\S]*?(?=## Say what you did)/, '## A new change\n\nAlways a small change.\n\n### Names\n\nShort ones.\n\n'))
    const edited = await lines()
    expect(edited).toContain('Always a small change.\n\n### Names\n\nShort ones.')
    expect(edited).not.toContain('**2. Choose the kind')
    // a copy from before this section, and one that the team deleted
    await own(text.replace(/## A new change[\s\S]*?(?=## Say what you did)/, ''))
    expect(await lines()).toBe(shipped)
    await own(null)
    expect(await lines()).toBe(shipped)
    await own(text)
  })

  test('before the card it proposes; after it, it asks once at most and writes', async () => {
    const agreed = await lines({ agreed: true })
    expect(agreed).toContain('You are at step 6')
    expect(agreed).toContain('one card of at most three questions')
    expect(agreed).toContain('Propose no card again')
    expect(await lines({ agreed: true, canAsk: false })).toContain('you cannot ask with a card in this chat, so write the first draft now')
  })

  test('DPH-7: with one page for each feature it is told which card it is before the steps, and what goes into the page after it', async () => {
    const shipped = await lines()
    for (const text of ['The card is one of these:', '**A new feature:**']) expect(shipped).not.toContain(text)
    const card = await lines({ onePage: true })
    expect(card.indexOf('The card is one of these:')).toBeLessThan(card.indexOf('**1. Is there a page about it already?**'))
    expect(card).toContain('**The page of a feature of which nothing is built.**')
    const draft = await lines({ onePage: true, agreed: true })
    expect(draft).toContain('write into it what the feature does')
    expect(draft).not.toContain('The card is one of these:')
  })

  test('which questions are about it: one that was sent as such, and the answers to the questions that followed it', () => {
    const message = (id: string, over: object = {}) => ({ id, role: 'person' as const, task: null, answers: null, ...over })
    const answers = (messageId: string) => ({ answers: { messageId, skipped: false, items: [] } as never })
    const all = [message('q1', { task: 'new_change' }), message('a1', { role: 'agent' }), message('q2', answers('a1')), message('a2', { role: 'agent' }), message('q3', answers('a2')), message('a3', { role: 'agent' }), message('q4'), message('a4', { role: 'agent' }), message('q5', answers('a4')), message('q6', answers('gone'))]
    expect(all.filter((m) => m.role === 'person' && isAboutNewChange(all, m)).map((m) => m.id)).toEqual(['q1', 'q2', 'q3'])
  })
})
