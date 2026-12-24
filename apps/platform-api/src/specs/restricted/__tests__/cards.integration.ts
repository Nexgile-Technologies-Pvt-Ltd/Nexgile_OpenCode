/**
 * TRC-9 (#936) against PostgreSQL: a card of Ask the agent whose answer had words of a restricted file. Create asks first and nothing is
 * made until its person says so; Send anyway makes it and marks the document; Leave out makes nothing, and the chat goes on without the
 * file; what says nothing the agent wrote (moving, deleting) does not ask. What shows a file's own words to others asks too: a shared
 * chat, a list of what a file demands and the people it is for, and the approvals read out of a file.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { AgentChatProposal, DocumentMark } from '@nexgile/platform-client'
import { setDefaultAiConnection, shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { A, P, project, w } from '../../../knowledge/__tests__/sync-world.ts'
import { aSpec, app, audits, closeRestrictedWorld, endTurn, filesFor, freshRestrictedWorld, label, markOf, openRestrictedWorld, path, reads, setFlag, shown, tool, turnOf, type Turn } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openRestrictedWorld('restricted-cards'), 120_000)
afterAll(closeRestrictedWorld)
beforeEach(async () => {
  await freshRestrictedWorld()
  await w.t.admin`delete from document_restricted_sources where org_id = ${A}`
  await audits()
})

type Without<T> = T extends unknown ? Omit<T, 'id' | 'applied'> : never
/** The answer ends with this card. */
async function withCard(turn: Turn, card: Without<AgentChatProposal>): Promise<void> {
  await w.t.admin`update spec_agent_chat_messages set proposals = ${JSON.stringify([{ id: 'p1', applied: null, ...card }])}::text::jsonb where id = ${turn.messageId}`
  await endTurn(turn)
}
const create = async (who: Person, turn: Turn, answer: Record<string, unknown> = {}) => {
  const res = await app.call(who, 'POST', path(`/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`), { proposalId: 'p1', ...answer })
  return { status: res.status, code: (res.body?.error?.code ?? null) as string | null, details: res.body?.error?.details as { reason?: string; way?: string; sources?: DocumentMark } | undefined, applied: res.body?.proposal?.applied ?? null }
}
const invoice = (documentId: string): Without<AgentChatProposal> => ({
  kind: 'suggestion',
  documentId,
  documentTitle: 'Requirements',
  summary: 'The days of the contract',
  changes: [{ find: 'The shop SHALL send an invoice by email.', replace: 'The shop SHALL send an invoice within 30 days.' }],
})

describe('Create on a card', () => {
  test('of an answer that read a restricted file asks first; Send anyway makes it, with the mark', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await withCard(turn, invoice(spec.documentId))
    const before = await shown()
    const first = await create(P.editor, turn)
    expect(first).toMatchObject({ status: 409, code: 'confirmation_required', details: { reason: 'restricted_sources', way: 'text', sources: { files: 1, limited: true, readers: 1, label: null } } })
    expect(JSON.stringify(first.details)).not.toContain('30 days')
    // the answer to another question is no answer
    expect((await create(P.editor, turn, { acceptRestricted: 'f'.repeat(64) })).code).toBe('confirmation_required')
    expect({ shown: await shown(), audits: await audits(), mark: (await markOf(P.viewer, spec.documentId)).mark }).toEqual({ shown: before, audits: [], mark: null })

    const sent = await create(P.editor, turn, { acceptRestricted: first.details!.sources!.mark })
    expect(sent).toMatchObject({ status: 200, applied: { suggestionIds: [expect.any(String)] } })
    expect(await shown()).toEqual({ ...before, suggestions: before.suggestions + 1 })
    expect((await markOf(P.viewer, spec.documentId)).mark).toMatchObject({ files: 1, limited: true })
    const written = await audits()
    expect(written).toEqual([{ action: 'specs.restricted.text_decided', actor: P.editor.userId, details: expect.objectContaining({ choice: 'send', origin: 'chat' }) }])
    expect(JSON.stringify(written)).not.toContain('contract')
    // twice is once
    expect((await create(P.editor, turn, { acceptRestricted: first.details!.sources!.mark })).code).toBe('proposal_applied')
  })

  test('two sources: the stricter label is the one shown', async () => {
    const { ids } = await filesFor({ contract: 'open', payroll: 'open' })
    await label('Internal', [ids.contract!], { position: 9 })
    await label('Strictly confidential', [ids.payroll!], { position: 1 })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await reads(turn, ids.payroll!)
    await withCard(turn, invoice(spec.documentId))
    expect((await create(P.editor, turn)).details!.sources).toMatchObject({ files: 2, label: 'Strictly confidential', limited: false })
  })

  test('Leave out makes nothing; the next answer of the chat does not get the file, and its card asks nothing', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await withCard(turn, invoice(spec.documentId))
    const before = await shown()
    const left = await create(P.editor, turn, { leaveOutRestricted: true })
    expect(left).toMatchObject({ status: 200, applied: null })
    expect(await shown()).toEqual(before)
    expect((await audits()).map((a) => a.details.choice)).toEqual(['leave_out'])
    // the card is still there: its text had the file
    expect((await create(P.editor, turn)).code).toBe('confirmation_required')

    const next = await turnOf(P.editor, { chatId: turn.chatId })
    expect((await reads(next, ids.contract!)).code).not.toBeNull()
    expect((await tool(next, 'search_knowledge', { query: 'kingfisher' })).text).not.toContain('30 days')
    await withCard(next, invoice(spec.documentId))
    expect(await create(P.editor, next)).toMatchObject({ status: 200, applied: { suggestionIds: [expect.any(String)] } })
    expect((await markOf(P.viewer, spec.documentId)).mark).toBeNull()
  })

  test('a file that an earlier answer of the chat read counts too; one that everybody may read, or a label that does not ask, never', async () => {
    const { ids } = await filesFor({ contract: ['editor'], plan: 'open' })
    await label('Internal', [ids.plan!], { asks: false })
    const spec = await aSpec()
    const open = await turnOf(P.editor)
    await reads(open, ids.plan!)
    await withCard(open, invoice(spec.documentId))
    expect(await create(P.editor, open)).toMatchObject({ status: 200 })

    const earlier = await turnOf(P.editor)
    await reads(earlier, ids.contract!)
    await endTurn(earlier)
    const later = await turnOf(P.editor, { chatId: earlier.chatId })
    await withCard(later, { kind: 'work_items', summary: 'What follows', specId: null, items: [{ title: 'Pay within 30 days' }] })
    const before = await shown()
    const asked = await create(P.editor, later)
    expect(asked.code).toBe('confirmation_required')
    expect(await create(P.editor, later, { acceptRestricted: asked.details!.sources!.mark })).toMatchObject({ status: 200, applied: { workItems: [expect.anything()] } })
    expect((await shown()).items).toBe(before.items + 1)
  })

  test('a card that says nothing the agent wrote does not ask, and with the switch off none does', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await withCard(turn, { kind: 'delete', summary: 'No longer needed', target: { type: 'spec', id: spec.specId, label: 'Paying' } })
    // the question of every delete, not this one
    expect((await create(P.editor, turn)).details?.reason).toBeUndefined()

    const other = await turnOf(P.editor)
    await reads(other, ids.contract!)
    await withCard(other, invoice(spec.documentId))
    await setFlag('specs.restricted_sources', false)
    expect(await create(P.editor, other)).toMatchObject({ status: 200, applied: { suggestionIds: [expect.any(String)] } })
    expect(await audits()).toEqual([])
  })

  test('only the person of the chat is asked: for everybody else there is no card', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await withCard(turn, invoice(spec.documentId))
    for (const who of [P.owner, P.viewer]) expect(await create(who, turn, { leaveOutRestricted: true })).toMatchObject({ status: 404, code: 'not_found' })
    expect(await audits()).toEqual([])
  })
})

describe('reading the approvals in a file', () => {
  const read = async (who: Person, documentId: string, fileId: string, accept?: string) => {
    const res = await app.call(who, 'POST', path(`/documents/${documentId}/past-versions/read`), { fileId, ...(accept ? { acceptRestricted: accept } : {}) })
    return { code: (res.body?.error?.code ?? null) as string | null, details: res.body?.error?.details as { way?: string; sources?: DocumentMark } | undefined }
  }

  test('asks when not everybody may read the file, and tells nobody else that there is one', async () => {
    await setDefaultAiConnection(app, P.owner, A, (await shareAiConnection(app, P.owner, A)).slug)
    const { ids } = await filesFor({ minutes: ['owner'], hidden: ['editor'], plan: 'open' })
    const spec = await aSpec()
    const asked = await read(P.owner, spec.documentId, ids.minutes!)
    expect(asked).toMatchObject({ code: 'confirmation_required', details: { way: 'demands', sources: { files: 1, limited: true } } })
    expect((await read(P.owner, spec.documentId, ids.minutes!, asked.details!.sources!.mark)).code).not.toBe('confirmation_required')
    expect((await read(P.owner, spec.documentId, ids.plan!)).code).not.toBe('confirmation_required')
    expect((await read(P.owner, spec.documentId, ids.hidden!)).code).toBe((await read(P.owner, spec.documentId, Bun.randomUUIDv7())).code)
    expect((await audits()).map((a) => a.details.way)).toEqual(['demands'])
    expect((await app.call(P.owner, 'GET', path(`/spec-projects/${project}/held-texts`))).body.texts).toEqual([])
  })
})

describe('sharing a chat', () => {
  test('whose answers had words of a restricted file asks first', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await endTurn(turn)
    const item = await app.call(P.editor, 'POST', path(`/spec-projects/${project}/work-items`), { title: 'Pay the supplier' })
    expect(item.status).toBe(201)
    const share = (accept?: string, key?: string) => app.call(P.editor, 'POST', path(`/agent-chats/${turn.chatId}/shares`), { item: key ?? item.body.key ?? item.body.item?.key, ...(accept ? { acceptRestricted: accept } : {}) })
    // an item that is not there is said first: nobody weighs the sources of a chat that goes nowhere
    expect((await share(undefined, 'NO-404')).status).toBe(400)
    const asked = await share()
    expect({ status: asked.status, error: asked.body.error }).toMatchObject({ status: 409, error: { code: 'confirmation_required', details: { way: 'chat', sources: { files: 1, limited: true } } } })
    expect(((await w.t.admin`select count(*)::int as n from spec_work_item_shared_chats where org_id = ${A}`) as [{ n: number }])[0].n).toBe(0)
    expect((await share(asked.body.error.details.sources.mark)).body.share).toBeTruthy()
    expect((await audits()).map((a) => a.details.way)).toEqual(['chat'])
  })
})

describe('what a file demands', () => {
  const lists = () => path(`/spec-projects/${project}/demand-lists`)
  const answerOf = (res: { status: number; body: any }) => ({ status: res.status, code: (res.body?.error?.code ?? null) as string | null, details: res.body?.error?.details as { way?: string; sources?: DocumentMark } | undefined })
  const count = async () => ((await w.t.admin`select count(*)::int as n from demand_lists where org_id = ${A}`) as [{ n: number }])[0].n

  test('is read by everybody of the project: a list of a restricted file asks, one for its readers alone does not until it is opened', async () => {
    const { ids } = await filesFor({ tender: ['editor'], hidden: ['owner'] })
    const before = await count()
    const make = async (extra: Record<string, unknown>) => app.call(P.editor, 'POST', lists(), { name: `Tender ${Object.keys(extra).join(' ')}`, fileIds: [ids.tender], ...extra })
    const asked = answerOf(await make({}))
    expect(asked).toMatchObject({ status: 409, code: 'confirmation_required', details: { way: 'demands', sources: { files: 1, limited: true } } })
    expect(await count()).toBe(before)
    // a file that the caller may not read is not there for them
    for (const fileId of [ids.hidden, Bun.randomUUIDv7()]) expect(answerOf(await make({ fileIds: [fileId] }))).toMatchObject({ code: 'demands_refused', details: { problem: 'not_found', fileId } })
    expect((await make({ acceptRestricted: asked.details!.sources!.mark })).status).toBe(201)
    expect((await audits()).map((a) => a.details.way)).toEqual(['demands'])

    // for its caller alone: they may read it
    const own = await make({ name: 'Mine', people: [] })
    expect(own.status).toBe(201)
    let revision = own.body.revision as number
    const forPeople = async (people: string[] | null, accept?: string) => app.call(P.editor, 'PUT', `${lists()}/${own.body.id}/people`, { people, revision, ...(accept ? { acceptRestricted: accept } : {}) })
    for (const people of [[P.editor.userId, P.owner.userId], null]) {
      const wider = answerOf(await forPeople(people))
      expect(wider).toMatchObject({ status: 409, code: 'confirmation_required', details: { way: 'demands', sources: { files: 1, limited: true } } })
      const done = await forPeople(people, wider.details!.sources!.mark)
      expect(done.status).toBe(200)
      revision = done.body.list.revision
    }
    // fewer people: nobody new reads it
    expect((await forPeople([P.editor.userId])).body.error?.code).not.toBe('confirmation_required')
    expect((await audits()).map((a) => a.details.way)).toEqual(['demands', 'demands'])
  })
})

test('a list of controls asks for everybody of the organisation, the projects or not', async () => {
  const { ids } = await filesFor({ standard: ['owner'] })
  await w.t.admin`update knowledge_files set project_id = null where id = ${ids.standard!}`
  await w.t.admin`update knowledge_chunks set project_id = null where file_id = ${ids.standard!}`
  const make = (accept?: string) => app.call(P.owner, 'POST', path('/control-lists'), { name: 'Our standard', kind: 'regulation', fileIds: [ids.standard], ...(accept ? { acceptRestricted: accept } : {}) })
  const asked = await make()
  expect({ status: asked.status, error: asked.body.error }).toMatchObject({ status: 409, error: { code: 'confirmation_required', details: { way: 'demands', sources: { files: 1, limited: true, readers: 1 } } } })
  expect((await make(asked.body.error.details.sources.mark)).status).toBe(201)
  expect((await audits()).map((a) => a.details.way)).toEqual(['demands'])
})
