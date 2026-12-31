/**
 * DPH-8 on PostgreSQL, the co-editing service, the object store and the agent's tools: what the agent took from pictures and notes is shown
 * before anything is written (docs/specs/ask-the-agent.md, "From a picture").
 *
 * - the lists of `ask_questions`: what they take, what they refuse, and that only the person of the chat sees them;
 * - what the person strikes, adds and answers, and that a criterion can only rest on a line that is left;
 * - the same picture a second time: nothing is asked or written twice;
 * - "Keep the picture in Knowledge": who may, once, and what the source opens then;
 * - a model without eyes, a page of a PDF, and the switch.
 *
 * Run by `bun run test:platform taken.integration` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AgentChatAttachmentUpload, AgentChatDetail, SentAgentChatMessage, type AgentChatMessage, type TakenList } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { guardedValue } from '../../../../test/helpers/secret-guard.ts'
import { readAllRules } from '../../../../test/helpers/skills-read.ts'
import { BASE } from '../../../../test/helpers/two-orgs.ts'
import { JobRegistry, type JobContext } from '../../../jobs/registry.ts'
import { processExtractor } from '../../../knowledge/extractor.ts'
import { issueInternalAgentToken } from '../../../modules/oauth/internal-agent.ts'
import { bytes, png } from '../../__tests__/attachment-fixtures.ts'
import { AGENT_CHAT_EXTRACT_JOB } from '../../agent-chat/attachment-class.ts'
import { createChatAttachmentMetrics, registerChatAttachmentJobs } from '../../agent-chat/attachments.ts'
import { agentChatEnvOf, configureAgentChat } from '../../agent-chat/env.ts'
import { finishTurn, type AgentChatEnv } from '../../agent-chat/service.ts'
import { FlagsWorld, said, type Turn, type Who } from '../../flags/__tests__/flags-world.ts'

setDefaultTimeout(60_000)

const PDF = readFileSync(join(import.meta.dir, '../../../../../../packages/file-readers/src/__tests__/fixtures/pictures.pdf'))
const EYES = { connection: 'eyes', model: 'claude-opus-4-5' }
const BLIND = { connection: 'blind', model: 'deepseek-v4-pro' }
/** Words of the picture and the notes: in no audit entry, job or log line. */
const SECRET = 'Zitronenfalter'

let s: FlagsWorld
let env: AgentChatEnv
const registry = new JobRegistry()

beforeAll(async () => {
  s = await FlagsWorld.open()
  await shareAiConnection(s.deep, s.people.owner, s.orgId, { slug: BLIND.connection, name: 'Without eyes' })
  const made = await s.deep.call(s.people.owner, 'POST', `${s.org()}/ai-connections`, { slug: EYES.connection, name: 'With eyes', presetId: 'anthropic', providerType: 'anthropic', models: [EYES.model], defaultModel: EYES.model, apiKey: guardedValue(), workspaceScope: 'all' })
  expect([made.status, made.body.error ?? null]).toEqual([201, null])
  await s.w.t.admin`update org_ai_connections set models = ${JSON.stringify([BLIND.model])}::text::jsonb, default_model = ${BLIND.model} where org_id = ${s.orgId} and slug = ${BLIND.connection}`
  env = { ...agentChatEnvOf(s.deep.deps), now: () => s.w.clock.now, startTurn: () => undefined, stopTurn: async () => undefined }
  configureAgentChat(env)
  registerChatAttachmentJobs(registry, () => ({ objects: s.deep.deps.objects, extractor: processExtractor({ timeoutMs: 60_000, maxChars: 2_000_000, maxRssMb: 1024 }), concurrency: 2, metrics: createChatAttachmentMetrics(s.deep.deps.metrics.registry) }))
}, 120_000)
afterAll(async () => {
  configureAgentChat(null)
  const kept = ((await s.w.t.admin`select details::text as t from audit_events union all select data::text from spec_activity union all select payload::text from jobs`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const lines = [...s.w.lines, ...s.deep.lines].join('\n')
  await s.close()
  for (const place of [kept, lines]) expect(place).not.toContain(SECRET)
}, 60_000)
beforeEach(() => {
  s.w.clock.now += 3_601_000
})

// ── the person ──────────────────────────────────────────────────────────────

const chatPath = (chatId: string) => `${s.org()}/agent-chats/${chatId}`

async function newChat(projectId: string, model = EYES, who: Who = 'editor'): Promise<string> {
  const res = await s.deep.call(s.people[who], 'POST', `${s.org()}/spec-projects/${projectId}/agent-chats`, {})
  expect(res.status).toBe(201)
  await s.w.t.admin`update spec_agent_chats set model_connection = ${model.connection}, model_id = ${model.model} where id = ${res.body.chat.id}`
  return res.body.chat.id
}

/** A file, attached as the page does it: created, stored, checked and converted. */
async function attach(chatId: string, name: string, type: string, body: Uint8Array, who: Who = 'editor'): Promise<string> {
  const created = await s.deep.call(s.people[who], 'POST', `${chatPath(chatId)}/attachments`, { name, contentType: type, sizeBytes: body.length, sha256: createHash('sha256').update(body).digest('hex') })
  expect([created.status, created.body.error ?? null]).toEqual([201, null])
  const { attachment, objectId, upload } = AgentChatAttachmentUpload.parse(created.body)
  expect((await s.deep.fetch(upload.url.replace(new URL(upload.url).origin, BASE), { method: 'PUT', headers: upload.headers, body } as never)).status).toBe(200)
  expect((await s.deep.call(s.people[who], 'POST', `${s.org()}/objects/${objectId}/complete`)).status).toBe(200)
  expect(await s.deep.deps.objects.verify(s.orgId, objectId)).toEqual({ state: 'ready' })
  await registry.get(AGENT_CHAT_EXTRACT_JOB)!.handler({ orgId: s.orgId, attachmentId: attachment.id }, { db: s.w.t.db, log: s.w.deps.logger, now: () => new Date(s.w.clock.now), attempt: 1, maxAttempts: 3 } as unknown as JobContext)
  return attachment.id
}

/** A question with files; the turn of the answer, as its runner gets it. */
async function ask(projectId: string, chatId: string, body: Record<string, unknown>, who: Who = 'editor'): Promise<Turn & { question: AgentChatMessage }> {
  s.w.clock.now += 1000
  const res = await s.deep.call(s.people[who], 'POST', `${chatPath(chatId)}/messages`, body)
  expect([res.status, res.body.error ?? null]).toEqual([202, null])
  const { messageId, question } = SentAgentChatMessage.parse(res.body)
  const issued = await issueInternalAgentToken(s.w.t.db, { userId: s.people[who].userId, orgId: s.orgId, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(s.w.clock.now), turn: { chatId, messageId } })
  await readAllRules(s.w.t.db, s.orgId, projectId, { chatId, messageId })
  return { projectId, chatId, messageId, token: issued.accessToken, question }
}
async function ends(turn: Turn, text = 'Here is what I took.'): Promise<void> {
  const done = await finishTurn(env, { orgId: s.orgId, messageId: turn.messageId, status: 'done', text, usage: { model: EYES.model, costUsd: 0.001, toolCalls: 1 } })
  expect(done).not.toBeNull()
}
const messages = async (chatId: string, who: Who = 'editor') => AgentChatDetail.parse((await s.deep.call(s.people[who], 'GET', chatPath(chatId))).body).messages
const takenBy = async (turn: Turn): Promise<TakenList[]> => (await messages(turn.chatId)).find((m) => m.id === turn.messageId)!.taken ?? []
const code = (a: { isError?: boolean; structuredContent?: { code?: string } }) => (a.isError ? a.structuredContent?.code : null)
const sources = async (documentId: string, who: Who = 'editor') => (await s.deep.call(s.people[who], 'GET', `${s.org()}/documents/${documentId}/sources`)).body.items as Array<Record<string, any>>

// ── the invoice screen of the issue ─────────────────────────────────────────

const lines = [
  { kind: 'field', name: 'Supplier', says: 'a list to choose from', box: [5, 10, 40, 6] },
  { kind: 'field', name: 'Amount', box: [5, 20, 40, 6] },
  { kind: 'button', name: 'Approve', says: 'grey', box: [60, 80, 14, 5] },
  { kind: 'number', name: '3', says: 'red, beside the filter', unclear: true, box: [92, 4, 3, 3] },
  { kind: 'message', name: 'The amount is missing', box: [5, 27, 40, 4] },
]
const NOTES = `Meeting on Tuesday.\n\nAn invoice above 5,000 euros needs a second approval. ${SECRET} is the name of the trial.\n\nThe list is sorted by the due day.\n`
const what3 = { question: 'What does the red 3 beside the filter count?', options: ['Invoices that are overdue', 'Filters that are set'], recommended: 0 }
const rules = (...of: string[]) => `## Overview\n\nWhat people do with an invoice.\n\n## Requirements\n\n${of.map((r, i) => `- REQ-INV-${String(i + 1).padStart(3, '0')}: ${r}`).join('\n')}\n`

/** A chat whose sketch and notes were read and shown. */
async function shown(over: { projectId?: string; picture?: Uint8Array } = {}) {
  const projectId = over.projectId ?? (await s.project())
  const chatId = await newChat(projectId)
  const sketch = await attach(chatId, 'Sketch.png', 'image/png', over.picture ?? png(1200, 800, 64 + Math.floor(Math.random() * 5000)))
  const notes = await attach(chatId, 'Notes.md', 'text/markdown', bytes(NOTES))
  const turn = await ask(projectId, chatId, { text: 'Write the requirements from these.', attachmentIds: [sketch, notes] })
  const asked = await s.tool(turn, 'ask_questions', { questions: [what3], taken: [{ file: sketch, lines }, { file: notes, lines: [{ kind: 'fact', says: 'Above 5,000 a second approval is needed', quote: 'An invoice above 5,000 euros needs a second approval.' }] }] })
  expect([code(asked), said(asked)]).toEqual([null, expect.stringContaining('what you took (6 lines) and your question')])
  await ends(turn)
  return { projectId, chatId, sketch, notes, turn }
}
const answers = (turn: Turn, taken: Record<string, unknown> = {}) => ({ answers: { messageId: turn.messageId, skipped: false, answers: [{ questionId: 'q1', optionId: 'a' }], taken: { struck: [], added: [], ...taken } } })

describe('what the agent took', () => {
  test('is shown with its places and its question to the person of the chat alone; the person strikes, adds and answers; the page rests on the lines that are left', async () => {
    const { projectId, chatId, sketch, notes, turn } = await shown()
    const [picture, words] = await takenBy(turn)
    expect(picture).toMatchObject({ id: 'S1', from: 'attachment', refId: sketch, name: 'Sketch.png', isPicture: true, width: 1200, height: 800, leftOut: 0 })
    expect(picture!.lines.map((l) => [l.id, l.kind, l.name, l.unclear])).toEqual([['L1', 'field', 'Supplier', false], ['L2', 'field', 'Amount', false], ['L3', 'button', 'Approve', false], ['L4', 'number', '3', true], ['L5', 'message', 'The amount is missing', false]])
    expect(picture!.lines[2]!.box).toEqual({ x: 60, y: 80, width: 14, height: 5 })
    expect(words).toMatchObject({ id: 'S2', refId: notes, isPicture: false, lines: [{ id: 'L6', kind: 'fact', quote: 'An invoice above 5,000 euros needs a second approval.', box: null }] })
    // what tells one picture from another is the server's own
    expect(JSON.stringify(await messages(chatId))).not.toContain('"same"')
    for (const who of ['owner', 'admin', 'viewer', 'outsider'] as const) expect((await s.deep.call(s.people[who], 'GET', chatPath(chatId))).status).toBe(404)

    // a line that is not of this card
    for (const wrong of [{ struck: ['L9'] }, { added: [{ list: 'S7', text: 'x' }] }, { added: [{ list: 'S1', text: '  ' }] }]) expect((await s.deep.call(s.people.editor, 'POST', `${chatPath(chatId)}/messages`, answers(turn, wrong))).status).toBe(400)

    const next = await ask(projectId, chatId, answers(turn, { struck: ['L2'], added: [{ list: 'S1', text: 'A button Reject beside Approve' }] }))
    expect(next.question.text).toContain('Write the criteria for these 6 lines: L1, L3, L4, L5, L6, L7.')
    expect(next.question.text).toContain('I left out L2')
    expect(next.question.text).toContain('I added L7 to the picture Sketch.png: A button Reject beside Approve')
    expect(next.question.text).toContain('Invoices that are overdue')
    // a second answer to the same card is refused, and nothing of it is there
    expect((await s.deep.call(s.people.editor, 'POST', `${chatPath(chatId)}/messages`, answers(turn))).status).toBe(409)

    const markdown = rules('**Approve** is grey until each field is filled.', 'An invoice above 5,000 euros needs a second approval.', '**Reject** stands beside **Approve**.')
    const from = (anchor: string, taken: string) => ({ anchor, taken })
    const wrong = await s.propose(next, 'Approve an invoice', markdown, [], s.deep, { sources: [from('REQ-INV-001', 'L2'), from('REQ-INV-002', 'L12')] })
    expect([code(wrong), said(wrong)]).toEqual(['source_refused', expect.stringMatching(/“L2”\): The person struck this line[\s\S]*“L12”\): This chat has no line of this number/)])
    const good = await s.propose(next, 'Approve an invoice', markdown, [], s.deep, { sources: [from('REQ-INV-001', 'L3'), from('REQ-INV-002', 'L6'), from('REQ-INV-003', 'L7')] })
    expect(code(good)).toBeNull()
    // it is told what nothing rests on yet
    expect(said(good)).toContain('L1')
    expect(said(good)).toContain('Supplier')
    expect(said(good)).not.toContain('Amount"')
    const { documentId, suggestionIds } = await s.create(next)
    await s.accept(suggestionIds)

    const at = await sources(documentId)
    expect(at.map((x) => [x.anchor, x.kind])).toEqual([['REQ-INV-001', 'attachment'], ['REQ-INV-002', 'attachment'], ['REQ-INV-003', 'statement']])
    expect(at[0]).toMatchObject({ name: 'Sketch.png', quote: null, part: { kind: 'button', name: 'Approve', says: 'grey', box: { x: 60, y: 80, width: 14, height: 5 }, width: 1200, height: 800 } })
    expect(JSON.stringify(at)).not.toContain('"same"')
    expect(at[1]).toMatchObject({ quote: 'An invoice above 5,000 euros needs a second approval.' })
    expect(at[2]).toMatchObject({ quote: 'A button Reject beside Approve' })
    expect((await takenBy(turn))[0]!.lines.map((l) => l.at?.anchor ?? null)).toEqual([null, null, 'REQ-INV-001', null, null])
  })

  test('the same picture a second time, in another chat too: struck lines do not come back in the chat, and each line names the criterion that it has', async () => {
    const bytesOfIt = png(900, 700, 4711)
    const { projectId, chatId, turn } = await shown({ picture: bytesOfIt })
    const next = await ask(projectId, chatId, answers(turn, { struck: ['L2', 'L5'] }))
    expect(code(await s.propose(next, 'Approve an invoice', rules('**Approve** is grey until each field is filled.'), [], s.deep, { sources: [{ anchor: 'REQ-INV-001', taken: 'L3' }] }))).toBeNull()
    const { suggestionIds } = await s.create(next)
    await s.accept(suggestionIds)

    const again = await attach(chatId, 'The same.png', 'image/png', bytesOfIt)
    const second = await ask(projectId, chatId, { text: 'And this one.', attachmentIds: [again] })
    const asked = await s.tool(second, 'ask_questions', { questions: [what3], taken: [{ file: again, lines }] })
    expect([code(asked), said(asked)]).toEqual([null, expect.stringContaining('2 that they left out before are not in it.')])
    const [list] = await takenBy(second)
    expect(list!.leftOut).toBe(2)
    expect(list!.lines.map((l) => [l.id, l.name, l.at?.anchor ?? null])).toEqual([['L7', 'Supplier', null], ['L8', 'Approve', 'REQ-INV-001'], ['L9', '3', null]])
    await ends(second)
    const nothing = await ask(projectId, chatId, { text: 'Only what I left out, please.' })
    const none = await s.tool(nothing, 'ask_questions', { taken: [{ file: again, lines: [lines[1]!, lines[4]!] }] })
    expect([code(none), said(none)]).toEqual(['invalid_input', expect.stringContaining('left out every one')])

    // a colleague's chat knows the criterion, and nothing of what was struck in this one
    const other = await newChat(projectId, EYES, 'admin')
    const theirs = await attach(other, 'Sketch.png', 'image/png', bytesOfIt, 'admin')
    const third = await ask(projectId, other, { text: 'Write it.', attachmentIds: [theirs] }, 'admin')
    expect(code(await s.tool(third, 'ask_questions', { questions: [what3], taken: [{ file: theirs, lines }] }))).toBeNull()
    const their = (await messages(other, 'admin')).at(-1)!.taken![0]!
    expect(their.lines.map((l) => [l.name, l.at?.anchor ?? null])).toEqual([['Supplier', null], ['Amount', null], ['Approve', 'REQ-INV-001'], ['3', null], ['The amount is missing', null]])
  })

  test('what does not hold refuses the whole card and says what to do; nothing is kept', async () => {
    const projectId = await s.project()
    const chatId = await newChat(projectId)
    const [sketch, notes] = [await attach(chatId, 'Sketch.png', 'image/png', png(300, 200)), await attach(chatId, 'Notes.md', 'text/markdown', bytes(NOTES))]
    const elsewhere = await attach(await newChat(projectId), 'Other.png', 'image/png', png(301, 200))
    const turn = await ask(projectId, chatId, { text: 'An invoice has a due day.', attachmentIds: [sketch, notes] })
    const button = { kind: 'button', name: 'Approve' }
    const fact = (quote?: string) => ({ kind: 'fact', says: 'A second approval', ...(quote ? { quote } : {}) })
    for (const [input, words] of [
      [{ taken: [{ file: sketch, lines }] }, 'Ask about it in the same call'],
      [{ taken: [{ file: sketch, lines: [button, button] }] }, 'a second time'],
      [{ taken: [{ file: elsewhere, lines: [button] }] }, 'there is no such file'],
      [{ taken: [{ file: Bun.randomUUIDv7(), lines: [button] }] }, 'there is no such file'],
      [{ taken: [{ file: sketch, page: 1, lines: [button] }] }, 'only a PDF has pages'],
      [{ taken: [{ file: sketch, picture: 1, lines: [button] }] }, 'only a knowledge file has numbered pictures'],
      [{ taken: [{ file: notes, lines: [fact()] }] }, 'needs the quote'],
      [{ taken: [{ file: notes, lines: [fact('An invoice above 9,000 euros needs a second approval.')] }] }, 'quote'],
      [{ taken: [{ lines: [fact('An invoice has two due days.')] }] }, "not in the person's messages"],
      [{ questions: [what3], taken: [{ file: sketch, lines: [button] }, { file: notes, lines: [{ ...fact('The list is sorted by the due day.'), differs: ['3.1'] }] }] }, 'names no line'],
      [{ taken: [{ file: sketch, lines: [button] }, { file: notes, lines: [{ ...fact('The list is sorted by the due day.'), differs: ['1.1'] }] }] }, 'Ask about each of them'],
      [{ questions: [], taken: [] }, 'taken'],
      [{ questions: [] }, 'needs a question'],
    ] as const) {
      const refused = await s.tool(turn, 'ask_questions', input as Record<string, unknown>)
      expect([code(refused), said(refused)]).toEqual(['invalid_input', expect.stringContaining(words)])
    }
    expect((await messages(chatId)).at(-1)!.taken ?? null).toBeNull()
    // nothing of this card was agreed to, so nothing can rest on it
    const good = await s.tool(turn, 'ask_questions', { taken: [{ file: sketch, lines: [{ ...button, says: 'my card is 4111 1111 1111 1111' }] }, { lines: [{ kind: 'fact', says: 'It has a due day', quote: 'an invoice has a DUE day.' }] }] })
    expect([code(good), said(good)]).toEqual([null, expect.stringContaining('The person sees what you took (2 lines) in a card')])
    expect(JSON.stringify(await takenBy(turn))).not.toContain('4111 1111')
    const early = await s.propose(turn, 'Approve an invoice', rules('**Approve** is grey.'), [], s.deep, { sources: [{ anchor: 'REQ-INV-001', taken: 'L1' }] })
    expect([code(early), said(early)]).toEqual(['source_refused', expect.stringContaining('REQ-INV-001')])
    expect(code(await s.tool(turn, 'ask_questions', { taken: [{ file: sketch, lines: [button] }] }))).toBe('forbidden')
    await ends(turn)
    const skipped = await ask(projectId, chatId, { answers: { messageId: turn.messageId, skipped: true, answers: [] } })
    expect(skipped.question.text).toContain('I do not want you to write anything from what you took')
    expect(code(await s.propose(skipped, 'Approve an invoice', rules('**Approve** is grey.'), [], s.deep, { sources: [{ anchor: 'REQ-INV-001', taken: 'L1' }] }))).toBe('source_refused')
  })
})

describe('Keep the picture in Knowledge', () => {
  const filesOf = async (projectId: string) => (await s.w.t.admin`select f.name, f.status, v.content_type as type from knowledge_files f join knowledge_versions v on v.file_id = f.id where f.project_id = ${projectId} order by f.created_at`) as Array<{ name: string; status: string; type: string }>

  test('the picture is there once, for everybody who reads the page; the notes stay with the chat', async () => {
    const picture = png(1000, 600, 99)
    const { projectId, chatId, turn } = await shown({ picture })
    // two presses at once keep one picture, and one of them is the answer
    const both = await Promise.all([0, 1].map(() => s.deep.call(s.people.editor, 'POST', `${chatPath(chatId)}/messages`, answers(turn, { keepPictures: true }))))
    expect(both.map((r) => r.status).toSorted()).toEqual([202, 409])
    expect(await filesOf(projectId)).toEqual([{ name: 'Sketch.png', status: 'processing', type: 'image/png' }])
    const { messageId } = both.find((r) => r.status === 202)!.body
    const issued = await issueInternalAgentToken(s.w.t.db, { userId: s.people.editor.userId, orgId: s.orgId, projectId, scopes: ['specs:read', 'specs:write'], ttlSeconds: 900, now: new Date(s.w.clock.now), turn: { chatId, messageId } })
    const next: Turn = { projectId, chatId, messageId, token: issued.accessToken }
    await readAllRules(s.w.t.db, s.orgId, projectId, { chatId, messageId })
    await s.w.t.admin`update knowledge_files set status = 'ready' where project_id = ${projectId}`
    expect(code(await s.propose(next, 'Approve an invoice', rules('**Approve** is grey.', 'Above 5,000 euros somebody else approves too.'), [], s.deep, { sources: [{ anchor: 'REQ-INV-001', taken: 'L3' }, { anchor: 'REQ-INV-002', taken: 'L6' }] }))).toBeNull()
    const { documentId, suggestionIds } = await s.create(next)
    await s.accept(suggestionIds)
    const [button, fact] = await sources(documentId, 'viewer')
    expect(button).toMatchObject({ kind: 'knowledge', readable: true, name: 'Sketch.png', part: { kind: 'button', name: 'Approve' } })
    expect(fact!.kind).toBe('attachment')

    // the same picture from a colleague's chat rests on the file that is there
    const other = await newChat(projectId, EYES, 'admin')
    const theirs = await attach(other, 'Copy.png', 'image/png', picture, 'admin')
    const third = await ask(projectId, other, { text: 'Write it.', attachmentIds: [theirs] }, 'admin')
    expect(code(await s.tool(third, 'ask_questions', { taken: [{ file: theirs, lines: [lines[0]!] }] }))).toBeNull()
    await ends(third)
    await ask(projectId, other, { answers: { messageId: third.messageId, skipped: false, answers: [], taken: { struck: [], added: [], keepPictures: true } } }, 'admin')
    expect(await filesOf(projectId)).toHaveLength(1)
  })

  test('nothing is kept without the word of the person, for a picture whose lines are all struck, and for who may not add files', async () => {
    const one = await shown()
    await ask(one.projectId, one.chatId, answers(one.turn))
    expect(await filesOf(one.projectId)).toEqual([])
    const two = await shown()
    await ask(two.projectId, two.chatId, answers(two.turn, { struck: ['L1', 'L2', 'L3', 'L4', 'L5'], keepPictures: true }))
    expect(await filesOf(two.projectId)).toEqual([])

    const projectId = await s.project()
    const chatId = await newChat(projectId, EYES, 'viewer')
    const sketch = await attach(chatId, 'Sketch.png', 'image/png', png(640, 480), 'viewer')
    const turn = await ask(projectId, chatId, { text: 'What is in it?', attachmentIds: [sketch] }, 'viewer')
    expect(code(await s.tool(turn, 'ask_questions', { taken: [{ file: sketch, lines: [lines[0]!] }] }))).toBeNull()
    await ends(turn)
    await ask(projectId, chatId, { answers: { messageId: turn.messageId, skipped: false, answers: [], taken: { struck: [], added: [], keepPictures: true } } }, 'viewer')
    expect(await filesOf(projectId)).toEqual([])
  })
})

describe('a model without eyes', () => {
  test('is told so in place of the picture, with the models that can; nothing can be listed of a picture, and the notes still can', async () => {
    const projectId = await s.project()
    const chatId = await newChat(projectId, BLIND)
    const [sketch, notes, pdf] = [await attach(chatId, 'Sketch.png', 'image/png', png(300, 200)), await attach(chatId, 'Notes.md', 'text/markdown', bytes(NOTES)), await attach(chatId, 'Offer.pdf', 'application/pdf', PDF)]
    const turn = await ask(projectId, chatId, { text: 'Write the requirements from these.', attachmentIds: [sketch, notes, pdf] })
    for (const args of [{ attachmentId: sketch }, { attachmentId: pdf, page: 1 }]) {
      const looked = await s.tool(turn, 'read_chat_attachment', args)
      expect(looked.structuredContent).toMatchObject({ shown: false, notShown: 'model_cannot_see' })
      expect(looked.content.map((c) => c.type)).toEqual(['text'])
      expect(said(looked)).toContain(`this model (${BLIND.model}) cannot look at pictures. ${EYES.model} can`)
    }
    const refused = await s.tool(turn, 'ask_questions', { taken: [{ file: sketch, lines: [lines[0]!] }] })
    expect([code(refused), said(refused)]).toEqual(['invalid_input', expect.stringContaining('this model cannot look at pictures')])
    expect(code(await s.tool(turn, 'ask_questions', { taken: [{ file: notes, lines: [{ kind: 'fact', says: 'It is sorted by the due day', quote: 'The list is sorted by the due day.' }] }] }))).toBeNull()
    // a card without any question waits for its person as one with questions does
    await ends(turn)
    const waits = async () => ((await s.deep.call(s.people.editor, 'GET', `${s.org()}/spec-projects/${projectId}/home`)).body.waits.items as Array<{ kind: string; chatId?: string; waiting?: number }>).filter((w) => w.kind === 'chat_question')
    expect(await waits()).toMatchObject([{ chatId, waiting: 1 }])
    await ask(projectId, chatId, { answers: { messageId: turn.messageId, skipped: true, answers: [] } })
    expect(await waits()).toEqual([])
    // the page can tell before anything is sent
    const list = await s.deep.call(s.people.editor, 'GET', `${s.org()}/spec-projects/${projectId}/agent-models`)
    expect([list.body.default, ...list.body.models].map((m: { model: string; seesPictures?: boolean }) => [m.model, m.seesPictures])).toEqual(expect.arrayContaining([[BLIND.model, false], [EYES.model, true]]))
  })

  test('and so is the one that the word of the chat stood for (TIM-2), whatever the chat would have by its name', async () => {
    const projectId = await s.project()
    const chatId = await newChat(projectId, EYES)
    const sketch = await attach(chatId, 'Sketch.png', 'image/png', png(300, 200))
    const turn = await ask(projectId, chatId, { text: 'Write the requirements from this.', attachmentIds: [sketch] })
    const stood = { word: 'strong', kind: 'strong', work: 'build', ...BLIND }
    await s.w.t.admin`update spec_agent_chat_messages set answer_model = ${JSON.stringify(stood)}::text::jsonb where id = ${turn.messageId}`
    expect((await s.tool(turn, 'read_chat_attachment', { attachmentId: sketch })).structuredContent).toMatchObject({ shown: false, notShown: 'model_cannot_see' })
    await s.w.t.admin`update spec_agent_chat_messages set answer_model = ${JSON.stringify({ ...stood, ...EYES })}::text::jsonb where id = ${turn.messageId}`
    expect((await s.tool(turn, 'read_chat_attachment', { attachmentId: sketch })).structuredContent).toMatchObject({ shown: true })
  })
})

describe('a page of an attached PDF', () => {
  test('is a picture for the agent and for the person of the chat, and for nobody else', async () => {
    const projectId = await s.project()
    const chatId = await newChat(projectId)
    const pdf = await attach(chatId, 'Offer.pdf', 'application/pdf', PDF)
    const sketch = await attach(chatId, 'Sketch.png', 'image/png', png(300, 200))
    const turn = await ask(projectId, chatId, { text: 'Page 1, please.', attachmentIds: [pdf, sketch] })
    const looked = await s.tool(turn, 'read_chat_attachment', { attachmentId: pdf, page: 1 })
    expect(looked.structuredContent).toMatchObject({ shown: true, notShown: null, text: null })
    expect(looked.content[1]).toMatchObject({ type: 'image', mimeType: 'image/png' })
    const { width, height } = looked.structuredContent
    expect(Math.max(width, height)).toBeLessThanOrEqual(2000)
    for (const args of [{ attachmentId: pdf, page: 900 }, { attachmentId: sketch, page: 1 }]) expect((await s.tool(turn, 'read_chat_attachment', args)).structuredContent).toMatchObject({ shown: false, notShown: 'no_page' })
    expect(code(await s.tool(turn, 'ask_questions', { taken: [{ file: pdf, page: 1, lines: [lines[0]!] }] }))).toBeNull()
    expect((await takenBy(turn))[0]).toMatchObject({ refId: pdf, page: 1, isPicture: true, name: 'Offer.pdf' })

    const page = (n: number | string, who: Who = 'editor', via = s.deep) => via.call(s.people[who], 'GET', `${chatPath(chatId)}/attachments/${pdf}/pages/${n}`)
    const own = await page(1)
    expect([own.status, own.headers.get('content-type'), own.headers.get('cache-control')]).toEqual([200, 'image/png', 'no-store'])
    expect((await page(900)).status).toBe(404)
    for (const who of ['owner', 'viewer', 'outsider'] as const) expect((await page(1, who)).status).toBe(404)
    expect([400, 422]).toContain((await page('x')).status)
    expect([(await page(1, 'editor', s.w as never)).status]).toEqual([403])
  })
})

test('with the switch off the lists are refused with what to do instead, and a question alone is as before', async () => {
  const projectId = await s.project()
  const chatId = await newChat(projectId)
  const sketch = await attach(chatId, 'Sketch.png', 'image/png', png(300, 200))
  const turn = await ask(projectId, chatId, { text: 'Write it.', attachmentIds: [sketch] })
  const off = await s.tool(turn, 'ask_questions', { questions: [what3], taken: [{ file: sketch, lines }] }, s.w)
  expect([code(off), said(off)]).toEqual(['feature_disabled', expect.stringContaining('Say in your answer what you took')])
  const alone = await s.tool(turn, 'ask_questions', { questions: [what3] }, s.w)
  expect([code(alone), alone.structuredContent.asked]).toEqual([null, 1])
  expect((await messages(chatId)).at(-1)).toMatchObject({ questions: [{ id: 'q1' }] })
  expect((await messages(chatId)).at(-1)!.taken ?? null).toBeNull()
})
