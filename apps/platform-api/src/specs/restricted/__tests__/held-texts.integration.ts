/**
 * TRC-9 (#936) against PostgreSQL: what an agent writes from a file that not everybody of the project may read, or that has a
 * confidentiality label, is not visible to the project before the person says so. Every way over `/mcp`: an answer of Ask the agent, an
 * automation's run, a connected program. The three choices, what the agent gets afterwards, and that no other tool, word or call gets
 * round the question.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { HELD_TEXT_DAYS, HELD_TEXTS_WAITING_MAX } from '@nexgile/platform-client'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { createRemovalHandler } from '../../../knowledge/removal/job.ts'
import { onlyFromOffice } from '../../../../test/helpers/address-list.ts'
import { switchOff } from '../../../../test/helpers/switched-off.ts'
import { removeFile } from '../../../knowledge/removal/remove.ts'
import { A, log, now, P, project, w } from '../../../knowledge/__tests__/sync-world.ts'
import { RESTRICTED_TOOL_RULES } from '../../../mcp/restricted.ts'
import { writeAreaMember } from '../../areas/store.ts'
import { createProjectDoc } from '../../project-docs.ts'
import { DEFAULT_SPECS_LIMITS, putMember } from '../../store.ts'
import { putVariants } from '../../variants/store.ts'
import { createWorkItem } from '../../work-items/service.ts'
import { forgetTexts, heldTextsJson, keepText, readTexts } from '../held.ts'
import { aSpec, app, audits, closeRestrictedWorld, colleague, decide, decideRaw, endTurn, filesFor, freshRestrictedWorld, held, label, markOf, openRestrictedWorld, path, program, reads, setFlag, shown, suggests, tool, turnOf } from './world.ts'

setDefaultTimeout(60_000)
beforeAll(() => openRestrictedWorld('restricted-texts'), 120_000)
afterAll(closeRestrictedWorld)
beforeEach(async () => {
  await freshRestrictedWorld()
  await w.t.admin`delete from spec_held_texts where org_id = ${A}`
  await w.t.admin`delete from program_given_files where org_id = ${A}`
  await audits()
})

const SECRET = 'SHALL send an invoice within 30 days'
const suggestionTexts = async (documentId: string) => ((await w.t.admin`select after_text as text, status, author_user_id as author, source from spec_suggestions where document_id = ${documentId} order by created_at`) as Array<{ text: string; status: string; author: string; source: string }>)

describe('an answer of Ask the agent', () => {
  test('#2548: the system of the project is switched off: what waits cannot be written any more, waits on, and can be thrown away; opened again, it is sent', async () => {
    const { ids } = await filesFor({ contract: ['editor', 'viewer'] })
    const [spec, other] = [await aSpec(), await aSpec()]
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    for (const { documentId } of [spec, other]) expect((await suggests(turn, documentId)).code).toBe('needs_person')
    const waiting = await held(P.editor)
    const textOf = (documentId: string) => waiting.find((t) => t.document?.id === documentId)!.id
    const open = await switchOff(w.t.admin, A, project)
    try {
      for (const choice of ['send', 'leave_out'] as const) {
        const refused = await decideRaw(P.editor, { ids: [textOf(spec.documentId)], choice })
        expect([refused.status, refused.body.error.code, refused.body.error.details.reason]).toEqual([403, 'forbidden', 'project_read_only'])
      }
      expect((await held(P.editor)).map((t) => t.state)).toEqual(['waiting', 'waiting'])
      expect(await suggestionTexts(spec.documentId)).toEqual([])
      expect((await decide(P.editor, 'cancel', [textOf(other.documentId)])).texts[0]).toMatchObject({ state: 'canceled' })
    } finally {
      await open()
    }
    expect((await decide(P.editor, 'send', [textOf(spec.documentId)])).texts[0]).toMatchObject({ state: 'sent', result: { code: 'ok' } })
    expect(await suggestionTexts(spec.documentId)).toHaveLength(1)
  })

  test('nobody of the project sees the suggestion before Send anyway; then it is the suggestion of the agent, and the document has the mark', async () => {
    const { ids } = await filesFor({ contract: ['editor', 'viewer'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    expect((await reads(turn, ids.contract!)).code).toBeNull()
    const before = await shown()

    const refused = await suggests(turn, spec.documentId)
    expect(refused.code).toBe('needs_person')
    // owner, colleague (an Admin of the organisation), editor and viewer
    expect(refused.text).toContain('a knowledge file that only 2 of the 4 people of this project may read')
    expect(refused.text).not.toContain('contract.md')
    // which file it is, as the agent knows it: it kept back the words of an open file before, and called that one restricted
    expect(refused.text).toContain(`(file ${ids.contract!})`)
    expect(refused.text).toContain('What you read in other places you may say.')
    expect(await shown()).toEqual(before)

    // the person sees it whole, with the files that they may read by name
    const [text] = await held(P.editor)
    expect(text).toMatchObject({ origin: 'chat', chatId: turn.chatId, messageId: turn.messageId, tool: 'suggest_spec_change', state: 'waiting', mayLeaveOut: true, by: null, document: { id: spec.documentId }, sources: { files: 1, label: null, limited: true, readers: 2, people: 4 }, files: [{ id: ids.contract, name: 'contract.md' }] })
    expect(JSON.stringify(text!.arguments)).toContain(SECRET)
    // nobody else, the project's Owner included: neither the list nor a decision, and not the database itself
    for (const other of [P.owner, colleague, P.viewer]) {
      expect(await held(other)).toEqual([])
      expect((await decideRaw(other, { ids: [text!.id], choice: 'send' })).status).toBe(404)
      expect(await w.t.db.withOrg(A, (tx) => tx.named('tests.held')`select id from spec_held_texts`, { userId: other.userId })).toHaveLength(0)
    }
    expect((await app.call(P.outsider, 'GET', path(`/spec-projects/${project}/held-texts`))).status).toBe(404)
    expect(await audits()).toEqual([])
    expect((await markOf(P.viewer, spec.documentId)).mark).toBeNull()

    // the answer may have ended meanwhile
    await endTurn(turn)
    const done = await decide(P.editor, 'send', [text!.id])
    expect(done.texts[0]).toMatchObject({ id: text!.id, state: 'sent', arguments: null, result: { code: 'ok' } })
    expect(await suggestionTexts(spec.documentId)).toEqual([expect.objectContaining({ status: 'pending', author: P.editor.userId, source: 'agent' })])
    expect((await suggestionTexts(spec.documentId))[0]!.text).toContain(SECRET)
    expect((await markOf(P.viewer, spec.documentId)).mark).toMatchObject({ files: 1, label: null, limited: true, readers: 2, people: 4 })
    // who, when and what; how many files, and never which
    const rows = await audits()
    expect(rows).toEqual([{ action: 'specs.restricted.text_decided', actor: P.editor.userId, details: expect.objectContaining({ choice: 'send', origin: 'chat', sources: 1, limited: true, labelled: false, tool: 'suggest_spec_change', document_id: spec.documentId, chat_id: turn.chatId }) }])
    expect(JSON.stringify(rows)).not.toContain('contract.md')
    expect(JSON.stringify(rows)).not.toContain(ids.contract!)

    // a second tab that decides again changes nothing
    expect((await decide(P.editor, 'cancel', [text!.id])).texts[0]!.state).toBe('sent')
    expect(await suggestionTexts(spec.documentId)).toHaveLength(1)
    expect(await audits()).toEqual([])
  })

  test('Leave out: nothing is written, the agent does not get the file any more in this chat, and what it writes then goes to the project at once', async () => {
    const { ids } = await filesFor({ contract: ['editor'], handbook: 'open' })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    const before = await shown()
    const done = await decide(P.editor, 'leave_out')
    expect(done).toEqual({ texts: [expect.objectContaining({ state: 'left_out', arguments: null })], jobIds: [] })
    expect(await shown()).toEqual(before)
    expect((await audits()).map((a) => a.details.choice)).toEqual(['leave_out'])
    await endTurn(turn)

    const next = await turnOf(P.editor, { chatId: turn.chatId })
    // as if it had never been, in every way to it; the person themself still reads it
    expect((await reads(next, ids.contract!)).code).toBe('not_found')
    expect((await tool(next, 'search_knowledge', { query: 'kingfisher', project: 'SYN' })).text).not.toContain('contract')
    expect((await tool(next, 'search_knowledge', { query: 'kingfisher', project: 'SYN' })).text).toContain('handbook')
    expect((await app.call(P.editor, 'GET', path(`/knowledge/${ids.contract}`))).status).toBe(200)
    expect((await suggests(next, spec.documentId, 'The shop SHALL send an invoice.')).code).toBeNull()
    expect((await markOf(P.owner, spec.documentId)).mark).toBeNull()
    expect(await held(P.editor, '?waiting=1')).toEqual([])
    // another chat of the same person gets it, and is asked again
    const other = await turnOf(P.editor)
    expect((await reads(other, ids.contract!)).code).toBeNull()
    expect((await suggests(other, spec.documentId, 'The shop SHALL send an invoice soon.')).code).toBe('needs_person')
  })

  test('Cancel drops it; the next text of the chat asks again', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    expect((await decide(P.editor, 'cancel')).texts[0]).toMatchObject({ state: 'canceled', arguments: null })
    expect(await suggestionTexts(spec.documentId)).toEqual([])
    expect((await audits()).map((a) => a.details.choice)).toEqual(['cancel'])
    expect((await suggests(turn, spec.documentId)).code).toBe('needs_person')
  })

  test('a file that everybody may read, and one with a label that nobody is asked about, behave as before', async () => {
    const { ids } = await filesFor({ handbook: 'open', leaflet: 'open' })
    await label('Public', [ids.leaflet!], { asks: false })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.handbook!)
    await reads(turn, ids.leaflet!)
    expect((await suggests(turn, spec.documentId)).code).toBeNull()
    expect(await held(P.editor)).toEqual([])
    expect((await markOf(P.editor, spec.documentId)).mark).toBeNull()
  })

  test('of two sources the stricter label is shown, and a file that everybody may read asks because of its label', async () => {
    const { ids } = await filesFor({ salary: 'open', plan: 'open', deal: ['editor'] })
    await label('Internal', [ids.plan!], { position: 2 })
    await label('Strictly confidential', [ids.salary!], { position: 1 })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.plan!)
    const first = await suggests(turn, spec.documentId)
    expect(first.code).toBe('needs_person')
    expect(first.text).toContain('a knowledge file with a confidentiality label')
    expect((await held(P.editor))[0]!.sources).toEqual({ files: 1, label: 'Internal', limited: false, readers: null, people: 4 })
    await reads(turn, ids.salary!)
    await reads(turn, ids.deal!)
    await suggests(turn, spec.documentId, 'The shop SHALL send an invoice later.')
    const texts = await held(P.editor)
    expect(texts.find((t) => t.sources.files === 3)!.sources).toEqual({ files: 3, label: 'Strictly confidential', limited: true, readers: 1, people: 4 })
    await decide(P.editor, 'send')
    expect((await markOf(P.viewer, spec.documentId)).mark).toMatchObject({ files: 3, label: 'Strictly confidential', limited: true, readers: 1, people: 4 })
  })

  test('the agent does not get round the question: other words, other tools, a file that is only named, a text without its source', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const item = await w.t.db.withOrg(A, (tx) => createWorkItem(tx, { audit: w.deps.auditSink, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, project, { title: 'Pay in time' }), { userId: P.owner.userId })
    // named without having been read
    const naming = await turnOf(P.editor)
    expect((await suggests(naming, spec.documentId, `The shop SHALL pay in time. [file](/knowledge/${ids.contract})`)).code).toBe('needs_person')

    const turn = await turnOf(P.editor)
    // a search is enough: its passages are words of the file
    expect((await tool(turn, 'search_knowledge', { query: 'kingfisher', project: 'SYN' })).text).toContain('contract')
    const before = await shown()
    const key = `SYN-${item.number}`
    const tries: Array<[string, Record<string, unknown>]> = [
      ['suggest_spec_change', { document: spec.documentId, kind: 'replace', quote: { exact: 'The shop SHALL send an invoice by email.' }, text: 'Something that says nothing of a source.', note: 'Shorter' }],
      ['comment_on_document', { document: spec.documentId, quote: { exact: 'an invoice by email' }, body: 'Paid within 30 days.' }],
      ['add_comment', { item: key, body: 'Paid within 30 days.' }],
    ]
    for (const [name, args] of tries) expect({ name, code: (await tool(turn, name, args)).code }).toEqual({ name, code: 'needs_person' })
    // once more, word for word: it is the same text, still waiting
    expect((await tool(turn, 'add_comment', { item: key, body: 'Paid within 30 days.' })).code).toBe('needs_person')
    expect(await shown()).toEqual(before)
    expect((await held(P.editor, `?chatId=${turn.chatId}`)).map((t) => t.tool).sort()).toEqual(['add_comment', 'comment_on_document', 'suggest_spec_change'])
    // no tool of the agent decides on a text
    expect(Object.keys(SPECS_MCP_TOOLS).filter((t) => /held|restricted|send_anyway/.test(t))).toEqual([])
    // every one that says something is held in a chat, or makes a card that asks
    expect(Object.entries(RESTRICTED_TOOL_RULES).filter(([, rule]) => rule === 'nothing').map(([name]) => name).sort()).toEqual(['link_pull_request', 'note_learning_patterns', 'note_only_on_paper', 'note_program', 'propose_demand_links', 'propose_demands', 'read_ticket_file', 'record_screen', 'record_try', 'set_workflow_state', 'start_next_work_item'])

    const sent = await decide(P.editor, 'send', (await held(P.editor, `?chatId=${turn.chatId}`)).map((t) => t.id))
    expect(sent.texts.map((t) => t.state)).toEqual(['sent', 'sent', 'sent'])
    expect(await shown()).toEqual({ ...before, suggestions: before.suggestions + 1, comments: before.comments + 1, itemComments: before.itemComments + 1 })
  })

  test('a call that cannot be made says so at once, and one that cannot be made any more says why after Send', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    expect((await suggests(turn, Bun.randomUUIDv7())).code).toBe('not_found')
    expect(await held(P.editor)).toEqual([])
    await suggests(turn, spec.documentId)
    await w.t.admin`update spec_documents set deleted_at = ${now()} where id = ${spec.documentId}`
    const [gone] = (await decide(P.editor, 'send')).texts
    expect(gone).toMatchObject({ state: 'failed', result: { code: 'not_found' } })
    expect(await suggestionTexts(spec.documentId)).toEqual([])
    await w.t.admin`update spec_documents set deleted_at = null where id = ${spec.documentId}`
  })

  test('what the agent can correct is refused before it waits: words, or a place of a source, that the document does not have', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    const source = { fileId: ids.contract!, quote: 'orders of contract are paid within 30 days' }
    const nowhere = await suggests(turn, spec.documentId, undefined, { sources: [{ ...source, anchor: 'A right answer' }] })
    expect({ code: nowhere.code, sources: nowhere.result.details }).toEqual({ code: 'source_refused', sources: { sources: [{ index: 0, problem: 'anchor_not_found' }] } })
    expect((await suggests(turn, spec.documentId, undefined, { quote: { exact: 'Words that stand nowhere.' } })).code).toBe('anchor_not_found')
    expect((await tool(turn, 'comment_on_document', { document: spec.documentId, quote: { exact: 'Words that stand nowhere.' }, body: 'Not what the contract says.' })).code).toBe('anchor_not_found')
    // the person who presses Send anyway cannot correct this one either (#1122)
    expect((await suggests(turn, spec.documentId, undefined, { kind: 'insert', quote: undefined, at: 'end', text: '##\n\nThe shop SHALL send a reminder.' })).code).toBe('invalid_input')
    expect(await held(P.editor)).toEqual([])
    // the trial wrote nothing, neither a suggestion nor its marks, and one that fits waits as before
    expect(await suggestionTexts(spec.documentId)).toEqual([])
    expect((await suggests(turn, spec.documentId, undefined, { sources: [{ ...source, anchor: 'Paying' }] })).code).toBe('needs_person')
    expect(await suggestionTexts(spec.documentId)).toEqual([])
    expect((await decide(P.editor, 'send')).texts).toMatchObject([{ state: 'sent' }])
    expect(await suggestionTexts(spec.documentId)).toHaveLength(1)
  })

  test('other tools are tried too, and a trial leaves nothing: no row, no number, no audit row', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    const rows = async () => ((await w.t.admin`select (select count(*)::int from question_sets where org_id = ${A}) as sets, (select count(*)::int from work_items where org_id = ${A}) as items, (select count(*)::int from audit_events where org_id = ${A} and action like 'specs.%') as audits`) as unknown[])[0]
    const before = (await rows()) as { sets: number; items: number }
    // without sets the tool reads what was asked already: that writes nothing, so nothing waits
    expect((await tool(turn, 'propose_question_sets', {})).code).toBeNull()
    expect(await held(P.editor)).toEqual([])
    const ask = (documentId: string) =>
      tool(turn, 'propose_question_sets', { sets: [{ title: 'Paying', role: 'Accounting', questions: [{ kind: 'choice', text: 'When is an invoice paid?', options: ['Within 30 days', 'Within 60 days'], becomes: 'THE shop SHALL be paid {answer}.', documentId }] }] })
    const nowhere = await ask(Bun.randomUUIDv7())
    expect(nowhere).toMatchObject({ code: 'invalid_input' })
    expect(nowhere.text).toContain('questions.0.documentId: must be a requirements document of this project')
    const it = await program(P.editor)
    await reads(it, ids.contract!)
    const item = (specOf: string) => tool(it, 'create_work_item', { project: 'SYN', title: 'Send the invoice within 30 days', spec: specOf })
    expect((await item('no-such-spec')).code).toBe('not_found')
    expect(await held(P.editor)).toEqual([])

    expect((await ask(spec.documentId)).code).toBe('needs_person')
    expect((await item(spec.slug)).code).toBe('needs_person')
    expect(await rows()).toEqual(before)
    expect((await decide(P.editor, 'send')).texts).toMatchObject([{ state: 'sent' }, { state: 'sent' }])
    expect(await rows()).toMatchObject({ sets: before.sets + 1, items: before.items + 1 })
  })

  test('#1123: what an id in the words stands for is said by its name, while it is there', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    const plan = Bun.randomUUIDv7()
    await w.t.admin`insert into cutover_plans (id, org_id, project_id, name, time_zone, starts_at, ends_at) values (${plan}, ${A}, ${project}, 'The night of the switch', 'UTC', '2027-03-06T20:00', '2027-03-07T04:00')`
    try {
      expect((await tool(turn, 'propose_cutover', { plan, steps: [{ name: 'Close the shops', kind: 'work', minutes: 15 }] })).code).toBe('needs_person')
      const [text] = await held(P.editor)
      expect(text).toMatchObject({ tool: 'propose_cutover', names: [{ id: plan, name: 'The night of the switch' }] })
      await w.t.admin`delete from cutover_plans where id = ${plan}`
      expect((await held(P.editor))[0]).toMatchObject({ names: [] })
    } finally {
      await w.t.admin`delete from cutover_plans where id = ${plan}`
    }
  })

  test('#1112: the documents, specs and rules that a call names are said by name, and only those of the project', async () => {
    const { ids } = await filesFor({ contract: ['editor'], handbook: 'open' })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    const question = { kind: 'choice', text: 'When is an invoice paid?', options: ['Within 30 days', 'Within 60 days'], becomes: 'THE shop SHALL be paid {answer}.', documentId: spec.documentId }
    expect((await tool(turn, 'propose_question_sets', { sets: [{ title: 'Paying', role: 'Accounting', questions: [question] }] })).code).toBe('needs_person')
    // every spec has a document "Requirements": which spec it is says the title of the spec
    const [{ title }] = (await w.t.admin`select s.title || ': ' || d.title as title from spec_documents d join specs s on s.id = d.spec_id where d.id = ${spec.documentId}`) as [{ title: string }]
    expect(title).toMatch(/: Requirements$/)
    expect((await held(P.editor))[0]).toMatchObject({ names: [{ id: spec.documentId, name: title }] })

    // who has a role on a part only is told of the documents of that part (SGN-7)
    const by = { userId: P.owner.userId, source: 'person' as const }
    const ctx = { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }
    const feature = (name: string) => w.t.db.withOrg(A, (tx) => createProjectDoc(tx, ctx, by, project, { kind: 'feature', name, title: name }), { userId: by.userId })
    const [mine, theirs] = [await feature('gift-cards'), await feature('old-prices')]
    const [role] = (await w.t.admin`delete from spec_project_members where project_id = ${project} and user_id = ${P.viewer.userId} returning role`) as Array<{ role: string }>
    try {
      const named = await w.t.db.withOrg(
        A,
        async (tx) => {
          await writeAreaMember(tx, { projectId: project, userId: P.viewer.userId, role: 'viewer', documentIds: [mine.id], by: P.owner.userId, at: new Date(w.clock.now) })
          await keepText(tx, { projectId: project, personId: P.viewer.userId, origin: 'program', caller: 'test', tool: 'propose_test_links', content: { arguments: { links: [{ document: mine.id }, { document: theirs.id }, { document: spec.documentId }] } }, files: [{ id: ids.handbook!, readers: null, labelId: null }] }, new Date(w.clock.now))
          return (await heldTextsJson(tx, P.viewer.userId, await readTexts(tx, P.viewer.userId, project, {}, new Date(w.clock.now)), new Date(w.clock.now)))[0]!.names
        },
        { userId: P.viewer.userId },
      )
      expect(named).toEqual([{ id: mine.id, name: 'gift-cards' }])
    } finally {
      await w.t.admin`delete from spec_project_area_members where project_id = ${project} and user_id = ${P.viewer.userId}`
      if (role) await w.t.db.withOrg(A, (tx) => putMember(tx, ctx, by, project, P.viewer.userId, role.role as 'viewer'), { userId: by.userId })
    }

    // a deleted document is not named any more
    await w.t.admin`update spec_documents set deleted_at = now() where id = ${spec.documentId}`
    expect((await held(P.editor))[0]).toMatchObject({ names: [] })
  })

  test("#1112: what a copy says otherwise is shown in its words, not as the comparison's ids, and can be sent", async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const list = '1. WHEN a customer pays by card, THE shop SHALL confirm the order within 14 days\n'
    const text = (rules: string) => `# Requirements Document: Paying\n\n## Requirements\n\n### Requirement 1: Paying\n\n**User Story:** As a customer, I want to pay, so that I get my order.\n\n#### Acceptance Criteria\n\n${rules}`
    const [common, copy] = [await aSpec(text(`${list}2. THE shop SHALL send an invoice by email\n`)), await aSpec(text(`${list.replace('14', '30')}2. THE shop SHALL print the article number\n`))]
    const dimensions = [{ name: 'Customer', variants: [{ code: 'NORD', name: 'Studio Nord' }] }]
    await w.t.db.withOrg(A, (tx) => putVariants(tx, { audit: w.deps.auditSink, limits: DEFAULT_SPECS_LIMITS, now: () => w.clock.now }, { userId: P.owner.userId, source: 'person' }, project, dimensions, 0), { userId: P.owner.userId })
    try {
      const turn = await turnOf(P.editor)
      await reads(turn, ids.contract!)
      const args = { document: common.documentId, copy: copy.documentId, variant: 'NORD' }
      // looking writes nothing and waits for nobody
      const found = await tool(turn, 'suggest_from_copy', args)
      expect(found.code).toBeNull()
      const differences = found.result.differences as Array<{ id: string; kind: string }>
      expect(differences.map((d) => d.kind).sort()).toEqual(['added', 'missing', 'value'])
      const of = (kind: string) => differences.find((d) => d.kind === kind)!.id
      expect((await tool(turn, 'suggest_from_copy', { ...args, suggest: [{ id: of('value'), names: ['Days to confirm'] }, { id: of('added') }, { id: of('missing') }] })).code).toBe('needs_person')
      const [waiting] = await held(P.editor)
      const names = new Map(waiting!.names.map((n) => [n.id, n.name]))
      expect(names.get(copy.documentId)).toMatch(/^Paying \d+$/)
      expect(names.get(of('added'))).toBe('+ THE shop SHALL print the article number')
      expect(names.get(of('missing'))).toBe('− THE shop SHALL send an invoice by email')
      expect(names.get(of('value'))).toMatch(/^WHEN .* within 14 days → WHEN .* within 30 days$/)
      // a copy that is not there is the call's to refuse: nothing is kept
      expect((await tool(turn, 'suggest_from_copy', { ...args, copy: Bun.randomUUIDv7(), suggest: [{ id: of('added') }] })).code).toBe('not_found')
      expect(await held(P.editor)).toHaveLength(1)
      expect((await decide(P.editor, 'send', [waiting!.id])).texts[0]).toMatchObject({ state: 'sent', names: [], result: { code: 'ok' } })
      expect((await suggestionTexts(common.documentId)).length).toBeGreaterThan(0)
    } finally {
      await w.t.admin`delete from spec_project_variants where project_id = ${project}`
    }
  })

  test('the role counts when it is sent: who became a Viewer meanwhile writes nothing', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    await w.t.admin`update spec_project_members set role = 'viewer' where project_id = ${project} and user_id = ${P.editor.userId}`
    expect((await decide(P.editor, 'send')).texts[0]).toMatchObject({ state: 'failed', result: { code: 'forbidden' } })
    expect(await suggestionTexts(spec.documentId)).toEqual([])
    await w.t.admin`update spec_project_members set role = 'editor' where project_id = ${project} and user_id = ${P.editor.userId}`
  })

  test('a file that is opened to everybody meanwhile: the text is sent without a mark', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    await w.t.admin`update knowledge_files set access_state = 'open', readers_id = null where id = ${ids.contract}`
    expect((await decide(P.editor, 'send')).texts[0]!.state).toBe('sent')
    expect((await markOf(P.editor, spec.documentId)).mark).toBeNull()
  })

  test('a file that its person may not open any more: the words are not shown and cannot be sent, until they may again', async () => {
    const { ids } = await filesFor({ contract: ['editor'], other: ['owner'] })
    const readers = async (from: string) => ((await w.t.admin`select readers_id as id from knowledge_files where id = ${from}`) as Array<{ id: string }>)[0]!.id
    const [mine, theirs] = [await readers(ids.contract!), await readers(ids.other!)]
    const readBy = (list: string) => w.t.admin`update knowledge_files set readers_id = ${list} where id = ${ids.contract}`
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)

    await readBy(theirs)
    const [closed] = await held(P.editor)
    expect(closed).toMatchObject({ closed: true, state: 'waiting', tool: 'suggest_spec_change', arguments: null, texts: [], files: [] })
    expect(JSON.stringify(closed)).not.toContain('30 days')
    const [audited, before] = [await audits(), await shown()]
    expect((await decide(P.editor, 'send')).texts).toMatchObject([{ state: 'waiting', closed: true, result: null }])
    // nothing was written or decided
    expect([await audits(), await shown()]).toEqual([audited, before])

    await readBy(mine)
    expect((await held(P.editor))[0]).toMatchObject({ closed: false, arguments: { text: 'The shop SHALL send an invoice within 30 days.' } })
    expect((await decide(P.editor, 'send')).texts[0]!.state).toBe('sent')

    // who cannot open it can still drop the text
    await suggests(turn, spec.documentId, 'The shop SHALL send a reminder after 30 days.')
    await readBy(theirs)
    expect((await decide(P.editor, 'cancel')).texts[0]!.state).toBe('canceled')
  })

  test('at most as many wait as may, and the agent is told to stop', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    await w.t.admin`insert into spec_held_texts (id, org_id, project_id, person_id, origin, chat_id, message_id, tool, document_id, content, file_ids, created_at, expires_at)
      select gen_random_uuid(), org_id, project_id, person_id, origin, chat_id, message_id, tool, document_id, content, file_ids, created_at, expires_at from spec_held_texts cross join generate_series(2, ${HELD_TEXTS_WAITING_MAX}) where org_id = ${A}`
    const over = await suggests(turn, spec.documentId, 'The shop SHALL send an invoice at once.')
    expect(over.code).toBe('limit_reached')
    expect(over.text).toContain('too many texts wait for a person already')
    expect(await held(P.editor, '?waiting=1')).toHaveLength(HELD_TEXTS_WAITING_MAX)
  })

  test('the kill switch: no question and no mark; what waits can still be decided on', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    await setFlag('specs.restricted_sources', false)
    expect((await suggests(turn, spec.documentId, 'The shop SHALL send an invoice.')).code).toBeNull()
    expect((await markOf(P.editor, spec.documentId)).mark).toBeNull()
    expect((await decide(P.editor, 'send')).texts[0]).toMatchObject({ result: { code: expect.any(String) } })
  })
})

describe("an automation's run", () => {
  test('waits for the run-as person, is never left out, and is sent after the run ended', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor, { automation: { name: 'Nightly look', tools: { read_knowledge_file: 'allow', suggest_spec_change: 'allow' } } })
    expect((await reads(turn, ids.contract!)).code).toBeNull()
    const refused = await suggests(turn, spec.documentId)
    expect(refused.code).toBe('needs_person')
    expect(await suggestionTexts(spec.documentId)).toEqual([])
    const [text] = await held(P.editor)
    expect(text).toMatchObject({ origin: 'automation', by: 'Nightly look', mayLeaveOut: false })
    expect((await decideRaw(P.editor, { ids: [text!.id], choice: 'leave_out' })).status).toBe(400)
    await w.t.admin`update automation_runs set status = 'succeeded', finished_at = ${now()} where org_id = ${A}`
    await endTurn(turn)
    expect((await decide(P.editor, 'send')).texts[0]).toMatchObject({ state: 'sent' })
    expect(await suggestionTexts(spec.documentId)).toEqual([expect.objectContaining({ source: 'automation', author: P.editor.userId })])
    expect((await markOf(P.viewer, spec.documentId)).mark).toMatchObject({ files: 1 })
  })
})

describe('a connected program', () => {
  test('is told where its person decides; what it writes in the next 24 hours waits, whatever it says about its source', async () => {
    const { ids } = await filesFor({ contract: ['editor'], handbook: 'open' })
    const spec = await aSpec()
    const p = await program(P.editor)
    await reads(p, ids.handbook!)
    expect((await suggests(p, spec.documentId, 'The shop SHALL send an invoice today.')).code).toBeNull()
    await reads(p, ids.contract!)
    const refused = await suggests(p, spec.documentId)
    expect(refused.code).toBe('needs_person')
    expect(refused.text).toMatch(/\/waiting-texts\.$/)
    expect(await suggestionTexts(spec.documentId)).toHaveLength(1)
    const [text] = await held(P.editor)
    expect(text).toMatchObject({ origin: 'program', mayLeaveOut: false, by: expect.any(String), chatId: null })
    // another program, and the same program of another person, did not read it
    expect((await suggests(await program(colleague), spec.documentId, 'The shop SHALL send an invoice on paper.')).code).toBeNull()
    expect((await decide(P.editor, 'send')).texts[0]).toMatchObject({ state: 'sent' })
    expect((await suggestionTexts(spec.documentId)).map((s) => s.text).join()).toContain(SECRET)

    // a day later it read nothing
    w.clock.now += 86_400_000 + 1_000
    expect((await suggests(p, spec.documentId, 'The shop SHALL send an invoice again.')).code).toBeNull()
  })

  test('a change of a note that has no place in it says so at once too', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const it = await program(P.editor)
    const note = await tool(it, 'create_knowledge_note', { name: 'Billing', markdown: '# Billing\n\nInvoices go out by email.\n', project: 'SYN' })
    expect(note).toMatchObject({ code: null })
    const file = (note.result as { note: { fileId: string } }).note.fileId
    await reads(it, ids.contract!)
    const change = (exact: string) => tool(it, 'suggest_knowledge_change', { file, kind: 'replace', quote: { exact }, text: `The shop ${SECRET}.`, note: 'As the contract says' })
    expect((await change('Invoices go out by post.')).code).toBe('anchor_not_found')
    expect(await held(P.editor)).toEqual([])
    expect((await change('Invoices go out by email.')).code).toBe('needs_person')
    expect((await decide(P.editor, 'send')).texts.map((t) => t.state)).toEqual(['sent'])
  })

  test('a program whose access was taken away meanwhile: the person read the text and sends it, with the role they have now', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const p = await program(P.editor)
    await reads(p, ids.contract!)
    await suggests(p, spec.documentId)
    await w.t.admin`update oauth_grants set revoked_at = ${now()}, revoked_reason = 'user' where user_id = ${P.editor.userId}`
    expect((await suggests(p, spec.documentId, 'Something else.').catch(() => ({ code: 'unauthorized' }))).code).toBe('unauthorized')
    expect((await decide(P.editor, 'send')).texts[0]!.state).toBe('sent')
    expect(await suggestionTexts(spec.documentId)).toEqual([expect.objectContaining({ source: 'mcp', author: P.editor.userId })])
  })

  test('an organisation that its programs reach only from the office (CTL-4): what a person lets through later is sent, wherever the program is by then', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const p = await program(P.editor)
    await reads(p, ids.contract!)
    await suggests(p, spec.documentId)
    await setFlag('cloud.ip_list', true)
    await onlyFromOffice(w, A, 'on', [app], ['tokens'])
    try {
      // the program itself is somewhere else
      expect((await suggests(p, spec.documentId, 'Something else.')).code).toBe('forbidden')
      expect((await decide(P.editor, 'send')).texts[0]!.state).toBe('sent')
      expect(await suggestionTexts(spec.documentId)).toEqual([expect.objectContaining({ source: 'mcp', author: P.editor.userId })])
    } finally {
      await onlyFromOffice(w, A, null, [app])
    }
  })
})

describe('the end of what waits', () => {
  test('after its days the words are gone, and later the row', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    expect(await forgetTexts(w.t.db, w.clock.now + (HELD_TEXT_DAYS - 1) * 86_400_000)).toMatchObject({ expired: 0, deleted: 0 })
    expect(await forgetTexts(w.t.db, w.clock.now + (HELD_TEXT_DAYS + 1) * 86_400_000)).toMatchObject({ expired: 1, deleted: 0 })
    expect((await w.t.admin`select state, content from spec_held_texts where org_id = ${A}`) as unknown[]).toEqual([{ state: 'expired', content: null }])
    expect((await decide(P.editor, 'send', (await held(P.editor)).map((t) => t.id))).texts[0]!.state).toBe('expired')
    expect(await forgetTexts(w.t.db, w.clock.now + 200 * 86_400_000)).toMatchObject({ deleted: 1 })
  })

  test('a file that is removed takes the texts with it that wait', async () => {
    const { ids } = await filesFor({ contract: ['editor'] })
    const spec = await aSpec()
    const turn = await turnOf(P.editor)
    await reads(turn, ids.contract!)
    await suggests(turn, spec.documentId)
    await w.t.db.withOrg(A, (tx) => removeFile(tx, { audit: w.deps.auditSink }, { userId: P.editor.userId }, ids.contract!, { reason: 'legal' }, now()), { userId: P.editor.userId })
    await createRemovalHandler({ objects: w.deps.objects })({}, { orgId: A, db: w.t.db, log: log.logger, now, signal: new AbortController().signal })
    expect((await w.t.admin`select state, content from spec_held_texts where org_id = ${A}`) as unknown[]).toEqual([{ state: 'expired', content: null }])
  })
})
