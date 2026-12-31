/**
 * SAG-09's schemas and routes: what a person may send, what an answer may carry (citations that lead only to http(s)
 * addresses, proposals with their ids), and the routes' shapes; EDT-1's changes of a chat across documents; GRN-2's
 * Questions card (the tool's input, the card as stored, the answers a person sends, the chat's `needsInput`).
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import {
  AGENT_CHAT_CONTEXT_KINDS,
  AGENT_CHAT_DECIDE_CODES,
  AGENT_CHAT_ERROR_CODES,
  AGENT_CHAT_LIMITS,
  AGENT_CHAT_ATTACHMENT_TYPES,
  AgentChat,
  AgentChatAnswers,
  AgentChatAttachment,
  AgentChatChanges,
  AgentChatCitation,
  AgentChatHelper,
  AgentChatHelperWithResult,
  AgentHelpersSettings,
  AgentChatQuestion,
  AgentChatQuestions,
  CreateAgentChatAttachmentBody,
  AgentChatMemory,
  AgentChatMessage,
  AgentChatMessageReference,
  AgentChatModelChoice,
  AgentModels,
  AgentChatProposal,
  AgentChatsQuery,
  ApplyAgentChatProposalBody,
  CorrectAgentChatSummaryBody,
  CreateAgentChatBody,
  DecideAgentChatChangesBody,
  DecideAgentChatChangesResult,
  ROUTES,
  SendAgentChatMessageBody,
  SentAgentChatMessage,
  ShareAgentChatBody,
  SharedAgentChat,
  SharedAgentChatMessage,
  SharedAgentChatHelper,
  SPECS_AGENT_CHAT_ROUTES,
  unansweredQuestions,
  UpdateAgentChatBody,
} from '@nexgile/platform-client'

const ID = '01936f3c-7a2b-7c4d-8e5f-60718293a4b6'
const AT = '2026-12-04T10:00:00.000Z'

describe('LIV-3: the helpers of an answer', () => {
  const helper = { id: 'h1', title: 'Checkout and its 4 parts', state: 'done', reason: null, stoppedBy: null, startedAt: AT, endedAt: AT, costUsd: 0.04, hasResult: true }

  test('one says what it looks into, how it stands and what it cost, and not what it told the agent: that is read apart', () => {
    expect(AgentChatHelper.parse(helper)).toEqual(helper as never)
    expect(AgentChatHelper.safeParse({ ...helper, result: 'Found.' }).success).toBe(false)
    expect(AgentChatHelperWithResult.parse({ ...helper, result: 'Found.', citations: [] }).result).toBe('Found.')
    for (const wrong of [{ id: 'h0' }, { id: '1' }, { title: '' }, { title: 'x'.repeat(121) }, { state: 'paused' }, { reason: 'bored' }, { costUsd: -1 }]) expect([wrong, AgentChatHelper.safeParse({ ...helper, ...wrong }).success]).toEqual([wrong, false])
    expect(AgentChatHelperWithResult.safeParse({ ...helper, result: 'x'.repeat(20_001), citations: [] }).success).toBe(false)
  })

  test('a copy of a chat has no place for its title, its cost or who stopped it', () => {
    expect(Object.keys(SharedAgentChatHelper.shape)).toEqual(['id', 'state', 'startedAt', 'endedAt'])
    expect(SharedAgentChatHelper.safeParse(helper).success).toBe(false)
  })

  test('an organisation allows none to four', () => {
    for (const atOnce of [0, 1, 4]) expect(AgentHelpersSettings.parse({ atOnce })).toEqual({ atOnce })
    for (const atOnce of [-1, 5, 1.5, '2', null, undefined]) expect(AgentHelpersSettings.safeParse({ atOnce }).success).toBe(false)
  })
})

describe('LIV-6: how much of a chat the agent still knows, and going on in a new one', () => {
  const memory = { usedPercent: 100, knownPercent: 60, firstKnownMessageId: ID, offer: true, continuedFrom: { id: ID, title: 'Basket' }, continuedIn: null }
  test('two whole percentages, the first message it gets, and the chats before and after', () => {
    expect(AgentChatMemory.parse(memory)).toEqual(memory)
    expect(AgentChatMemory.parse({ ...memory, firstKnownMessageId: null, continuedFrom: null, continuedIn: { id: ID, title: '' } }).continuedIn?.title).toBe('')
    for (const wrong of [{ usedPercent: 101 }, { usedPercent: 12.5 }, { knownPercent: -1 }, { offer: null }, { continuedIn: { id: ID } }, { chars: 40_000 }]) expect([wrong, AgentChatMemory.safeParse({ ...memory, ...wrong }).success]).toEqual([wrong, false])
  })
  test('the text of a corrected summary has 1 to 10,000 characters, and nothing else goes with it', () => {
    const takes = (body: unknown) => CorrectAgentChatSummaryBody.safeParse(body).success
    expect([takes({ text: 'x' }), takes({ text: 'x'.repeat(AGENT_CHAT_LIMITS.summaryChars) })]).toEqual([true, true])
    expect([takes({ text: '' }), takes({ text: 'x'.repeat(AGENT_CHAT_LIMITS.summaryChars + 1) }), takes({}), takes({ text: 1 }), takes({ text: 'x', status: 'done' })]).toEqual([false, false, false, false, false])
    // every character may take six bytes in JSON
    expect(SPECS_AGENT_CHAT_ROUTES['specs.agentChats.correctSummary'].maxBodyBytes).toBeGreaterThanOrEqual(AGENT_CHAT_LIMITS.summaryChars * 6 + 20)
  })
  test('Not now is a change of the chat, and cannot be taken back', () => {
    expect(UpdateAgentChatBody.parse({ goOnDeclined: true })).toEqual({ goOnDeclined: true })
    expect(UpdateAgentChatBody.safeParse({ goOnDeclined: false }).success).toBe(false)
  })
})

describe('the routes', () => {
  test('the organisation routes of a session, in ROUTES (LIV-6 added how much of a chat the agent still knows, going on in a new one and correcting its summary, LIV-1 the steps of an answer, LIV-3 its helpers and the stop of one, AGT-4.2 the five of a chat\'s files, AGT-5 update, read and export, AGT-6 the five of chats shared on work items, AGT-7 the models, AGT-9 removing a waiting message)', () => {
    const routes = Object.values(SPECS_AGENT_CHAT_ROUTES)
    expect(routes.map((r) => [r.id, r.method, r.path, ('status' in r ? r.status : 200)])).toEqual([
      ['specs.agentChats.list', 'GET', '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-chats', 200],
      ['specs.agentModels.list', 'GET', '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-models', 200],
      ['specs.agentChats.create', 'POST', '/api/v1/orgs/:orgId/spec-projects/:projectId/agent-chats', 201],
      ['specs.agentChats.get', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId', 200],
      ['specs.agentChats.send', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/messages', 202],
      ['specs.agentChats.events', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/events', 200],
      ['specs.agentChats.cancel', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/cancel', 200],
      ['specs.agentChats.removeQueued', 'DELETE', '/api/v1/orgs/:orgId/agent-chats/:chatId/queued/:messageId', 204],
      ['specs.agentChats.changeWaiting', 'PATCH', '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId', 200],
      ['specs.agentChats.delete', 'DELETE', '/api/v1/orgs/:orgId/agent-chats/:chatId', 204],
      ['specs.agentChats.update', 'PATCH', '/api/v1/orgs/:orgId/agent-chats/:chatId', 200],
      ['specs.agentChats.memory', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/memory', 200],
      ['specs.agentChats.goOn', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/continue', 200],
      ['specs.agentChats.correctSummary', 'PATCH', '/api/v1/orgs/:orgId/agent-chats/:chatId/summary', 200],
      ['specs.agentChats.read', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/read', 204],
      ['specs.agentChats.export', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/export.md', 200],
      ['specs.agentChats.apply', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/apply', 200],
      ['specs.agentChats.takeBack', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/take-back', 200],
      ['specs.agentChats.steps', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/steps', 200],
      ['specs.agentChats.helper', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/helpers/:helperId', 200],
      ['specs.agentChats.stopHelper', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/messages/:messageId/helpers/:helperId/stop', 200],
      ['specs.agentChats.changes', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/changes', 200],
      ['specs.agentChats.decideChanges', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/changes/decide', 200],
      ['specs.agentChats.createAttachment', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments', 201],
      ['specs.agentChats.attachments', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments', 200],
      ['specs.agentChats.attachment', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId', 200],
      ['specs.agentChats.deleteAttachment', 'DELETE', '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId', 204],
      ['specs.agentChats.readAttachment', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId/file', 302],
      ['specs.agentChats.attachmentPage', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/attachments/:attachmentId/pages/:page', 200],
      ['specs.agentChats.shares', 'GET', '/api/v1/orgs/:orgId/agent-chats/:chatId/shares', 200],
      ['specs.agentChats.share', 'POST', '/api/v1/orgs/:orgId/agent-chats/:chatId/shares', 201],
      ['specs.agentChats.itemShares', 'GET', '/api/v1/orgs/:orgId/work-items/:key/shared-chats', 200],
      ['specs.agentChats.itemShare', 'GET', '/api/v1/orgs/:orgId/work-items/:key/shared-chats/:shareId', 200],
      ['specs.agentChats.unshare', 'DELETE', '/api/v1/orgs/:orgId/work-items/:key/shared-chats/:shareId', 204],
    ])
    for (const r of routes) {
      expect({ id: r.id, auth: r.auth, scope: r.scope, inRoutes: (ROUTES as Record<string, unknown>)[r.id] === r }).toEqual({ id: r.id, auth: 'session', scope: 'org', inRoutes: true })
    }
  })

  test('sending, starting and applying take an Idempotency-Key; bodies are small', () => {
    const r = SPECS_AGENT_CHAT_ROUTES
    expect([r['specs.agentChats.create'].idempotency, r['specs.agentChats.send'].idempotency, r['specs.agentChats.apply'].idempotency]).toEqual(['supported', 'supported', 'supported'])
    // AGT-4: a question carries up to 64 KB of passages, which JSON may write six bytes to a character
    expect([r['specs.agentChats.create'].maxBodyBytes, r['specs.agentChats.send'].maxBodyBytes, r['specs.agentChats.apply'].maxBodyBytes]).toEqual([4096, 524_288, 1_048_576])
  })

  test('the answer stream is Server-Sent Events, resumed from `<messageId>:<seq>`', () => {
    const events = SPECS_AGENT_CHAT_ROUTES['specs.agentChats.events']
    expect(events.response).toEqual({ kind: 'sse' })
    const resume = (lastEventId: string) => events.query.safeParse({ lastEventId }).success
    expect(resume(`${ID}:0`)).toBe(true)
    expect(resume(`${ID}:123456789`)).toBe(true)
    expect(events.query.safeParse({}).success).toBe(true)
    for (const bad of ['', ID, `${ID}:`, `${ID}:-1`, `${ID}:1234567890`, '42', `${ID}:1\nevent: x`]) expect(resume(bad)).toBe(false)
  })
})

describe('a message', () => {
  const ok = (text: string) => SendAgentChatMessageBody.safeParse({ text }).success

  test('needs text that is not only blanks', () => {
    expect(ok('Why does the login need two steps?')).toBe(true)
    expect(ok('')).toBe(false)
    expect(ok('   \n\t ')).toBe(false)
  })

  test('at most 4,000 characters, counted as code points (an emoji is one)', () => {
    expect(ok('a'.repeat(AGENT_CHAT_LIMITS.messageChars))).toBe(true)
    expect(ok('a'.repeat(AGENT_CHAT_LIMITS.messageChars + 1))).toBe(false)
    expect(ok('😀'.repeat(AGENT_CHAT_LIMITS.messageChars))).toBe(true)
    expect(ok('😀'.repeat(AGENT_CHAT_LIMITS.messageChars + 1))).toBe(false)
  })

  test('nothing but the text', () => {
    expect(SendAgentChatMessageBody.safeParse({ text: 'hi', model: 'other' }).success).toBe(false)
  })
})

describe('AGT-4: the references of a question', () => {
  const ok = (references: unknown) => SendAgentChatMessageBody.safeParse({ text: 'Draft requirements from these', references }).success

  test('each kind by id; a document with a heading or a passage; none at all', () => {
    expect(ok([])).toBe(true)
    expect(
      ok([
        { kind: 'document', id: ID },
        { kind: 'document', id: ID, headingId: 'requirement-1-größe' },
        { kind: 'document', id: ID, headingId: 'requirement-1', passage: 'Ask for a code 😀' },
        { kind: 'workItem', id: ID },
        { kind: 'feedbackItem', id: ID },
        { kind: 'theme', id: ID },
        { kind: 'knowledgeFile', id: ID },
        { kind: 'member', id: ID },
      ]),
    ).toBe(true)
  })

  test('at most 30, and 64 KB of passages in all, in UTF-8 bytes', () => {
    expect(ok(Array.from({ length: AGENT_CHAT_LIMITS.referencesPerMessage }, () => ({ kind: 'theme', id: ID })))).toBe(true)
    expect(ok(Array.from({ length: AGENT_CHAT_LIMITS.referencesPerMessage + 1 }, () => ({ kind: 'theme', id: ID })))).toBe(false)
    const max = AGENT_CHAT_LIMITS.passageBytes
    expect(ok([{ kind: 'document', id: ID, passage: 'a'.repeat(max) }])).toBe(true)
    expect(ok([{ kind: 'document', id: ID, passage: 'a'.repeat(max + 1) }])).toBe(false)
    // three bytes a character
    expect(ok([{ kind: 'document', id: ID, passage: '€'.repeat(Math.floor(max / 3)) }])).toBe(true)
    expect(ok([{ kind: 'document', id: ID, passage: '€'.repeat(Math.floor(max / 3) + 1) }])).toBe(false)
    expect(ok([{ kind: 'document', id: ID, passage: 'a'.repeat(max / 2) }, { kind: 'document', id: ID, passage: 'b'.repeat(max / 2) }])).toBe(true)
    expect(ok([{ kind: 'document', id: ID, passage: 'a'.repeat(max / 2) }, { kind: 'document', id: ID, passage: 'b'.repeat(max / 2 + 1) }])).toBe(false)
  })

  test('a passage with text PostgreSQL can store; nothing else on a reference', () => {
    for (const passage of ['', '  \n ', 'a\u0000b']) expect(ok([{ kind: 'document', id: ID, passage }])).toBe(false)
    // half of an emoji, where a selection or a client's cut ended inside one, is repaired and never refused
    for (const [passage, stored] of [['half \uD83D', 'half \uFFFD'], ['\uDE00 half', '\uFFFD half'], ['whole \u{1F600}', 'whole \u{1F600}']]) {
      expect(SendAgentChatMessageBody.parse({ text: 'Draft', references: [{ kind: 'document', id: ID, passage }] }).references).toEqual([{ kind: 'document', id: ID, passage: stored! }])
    }
    expect(ok([{ kind: 'workItem', id: ID, passage: 'x' }])).toBe(false)
    expect(ok([{ kind: 'workItem', id: ID, headingId: 'x' }])).toBe(false)
    expect(ok([{ kind: 'document', id: ID, headingId: '../x' }])).toBe(false)
    expect(ok([{ kind: 'document', id: 'NC-12' }])).toBe(false)
    expect(ok([{ kind: 'page', id: ID }])).toBe(false)
    expect(ok([{ kind: 'theme', id: ID, title: 'mine' }])).toBe(false)
    expect(ok({ kind: 'theme', id: ID })).toBe(false)
  })

  test("a sent question's chips: a passage's start and length, never its text", () => {
    const chip = { kind: 'document', id: ID, headingId: null, heading: null, title: 'Requirements', documentKind: 'requirements', specId: ID, specSlug: 'sign-in', documentName: null }
    expect(AgentChatMessageReference.safeParse({ ...chip, passage: { quote: 'Ask for', chars: 7 } }).success).toBe(true)
    expect(AgentChatMessageReference.safeParse({ ...chip, passage: { quote: 'Ask for', chars: 7, text: 'Ask for' } }).success).toBe(false)
    expect(AgentChatMessageReference.safeParse({ ...chip, passage: null, passageText: 'x' }).success).toBe(false)
    expect(AgentChatMessageReference.safeParse({ kind: 'workItem', id: ID, key: 'NC-12', title: 'Lock' }).success).toBe(true)
    expect(AgentChatMessageReference.safeParse({ kind: 'member', id: ID, name: '' }).success).toBe(true)
  })
})

describe('starting a chat and the list', () => {
  test('the context is a document id or nothing', () => {
    expect(CreateAgentChatBody.safeParse({}).success).toBe(true)
    expect(CreateAgentChatBody.safeParse({ context: { documentId: ID } }).success).toBe(true)
    expect(CreateAgentChatBody.safeParse({ context: { documentId: 'not-an-id' } }).success).toBe(false)
    expect(CreateAgentChatBody.safeParse({ context: { documentId: ID, userId: ID } }).success).toBe(false)
  })

  test('the list takes 1 to 100 a page, 30 by default', () => {
    expect(AgentChatsQuery.parse({})).toEqual({ limit: 30, archived: 'exclude' })
    expect(AgentChatsQuery.parse({ limit: '100' }).limit).toBe(100)
    expect(AgentChatsQuery.safeParse({ limit: '101' }).success).toBe(false)
    expect(AgentChatsQuery.safeParse({ limit: '0' }).success).toBe(false)
  })
})

describe('an answer', () => {
  const code = (url: string) => AgentChatCitation.safeParse({ kind: 'code', marker: '[code:acme/app/src/a.ts:3]', repository: 'acme/app', path: 'src/a.ts', line: 3, url }).success

  test('a code citation leads only to an http(s) address', () => {
    expect(code('https://github.com/acme/app/blob/abc123/src/a.ts#L3')).toBe(true)
    expect(code('javascript:alert(1)')).toBe(false)
    expect(code('data:text/html,<script>alert(1)</script>')).toBe(false)
    expect(code('file:///etc/passwd')).toBe(false)
  })

  test('proposal ids are p1 to p99, and applying names one', () => {
    for (const id of ['p1', 'p10', 'p99']) expect(ApplyAgentChatProposalBody.safeParse({ proposalId: id }).success).toBe(true)
    for (const id of ['p', 'p100', 'P1', '1', 'p1 ', '__proto__']) expect({ id, ok: ApplyAgentChatProposalBody.safeParse({ proposalId: id }).success }).toEqual({ id, ok: false })
  })

  test('a suggestion proposal needs at least one change, at most ten', () => {
    const proposal = (changes: unknown[]) =>
      AgentChatProposal.safeParse({ id: 'p1', kind: 'suggestion', documentId: ID, documentTitle: 'Login', summary: 'Say two steps', changes, applied: null }).success
    expect(proposal([{ find: 'one step', replace: 'two steps' }])).toBe(true)
    expect(proposal([])).toBe(false)
    expect(proposal(Array.from({ length: 11 }, () => ({ find: 'a', replace: 'b' })))).toBe(false)
    expect(proposal([{ find: '', replace: 'b' }])).toBe(false)
  })

  test('a whole answer as the API sends it', () => {
    const message = {
      id: ID,
      chatId: ID,
      role: 'agent',
      text: 'Two steps [doc:' + ID + '#login].',
      status: 'failed',
      errorCode: 'cost_limit',
      seq: 3,
      citations: [{ kind: 'doc', marker: `[doc:${ID}#login]`, documentId: ID, blockId: 'login', specId: null, specName: null, documentKind: 'product', title: 'Product' }],
      proposals: [{ id: 'p1', kind: 'work_items', summary: 'Track it', specId: null, items: [{ title: 'Add the second step' }], applied: { at: AT, workItems: [{ id: ID, key: 'APP-1' }] } }],
      toolsUnreachable: false,
      costUsd: 0.5,
      model: 'deepseek-chat',
      createdAt: AT,
      finishedAt: AT,
    }
    expect(AgentChatMessage.parse(message)).toEqual(message as never)
    expect(AgentChatMessage.safeParse({ ...message, errorCode: 'quota' }).success).toBe(false)
    expect([...AGENT_CHAT_ERROR_CODES]).toEqual(['cost_limit', 'timeout', 'turn_failed', 'runner_unavailable', 'feature_disabled', 'lost', 'limit_reached', 'running_limit', 'runner_time_limit', 'plan_limit', 'budget_ended', 'code_unavailable', 'context_full', 'model_away', 'mistakes'])
  })
})

describe("EDT-1: a chat's changes across documents", () => {
  const doc = {
    documentId: ID,
    specId: ID,
    specSlug: 'login',
    specName: 'Login',
    kind: 'requirements',
    name: null,
    title: 'Requirements',
    locked: false,
    suggestions: { pending: 2, accepted: 1, rejected: 0, withdrawn: 0, outdated: 1 },
    adds: 1,
    takes: 1,
    comments: 3,
    firstChangeAt: AT,
    lastChangeAt: AT,
  }

  test('the list: counts by status, never negative; at most 200 documents', () => {
    const changes = { chatId: ID, documents: [doc], truncated: false, canDecide: true }
    expect(AgentChatChanges.parse(changes)).toEqual(changes as never)
    expect(AgentChatChanges.safeParse({ ...changes, documents: [{ ...doc, suggestions: { ...doc.suggestions, pending: -1 } }] }).success).toBe(false)
    expect(AgentChatChanges.safeParse({ ...changes, documents: [{ ...doc, comments: 1.5 }] }).success).toBe(false)
    expect(AgentChatChanges.safeParse({ ...changes, documents: [{ ...doc, kind: 'notes' }] }).success).toBe(false)
    expect(AgentChatChanges.safeParse({ ...changes, extra: 1 }).success).toBe(false)
    expect(AGENT_CHAT_LIMITS.changedDocuments).toBe(200)
    expect(AgentChatChanges.safeParse({ ...changes, documents: Array.from({ length: 201 }, () => doc) }).success).toBe(false)
  })

  test('the decide body: accept or reject, every document or 1 to 200 named ones, nothing else', () => {
    expect(DecideAgentChatChangesBody.safeParse({ decision: 'accept' }).success).toBe(true)
    expect(DecideAgentChatChangesBody.safeParse({ decision: 'reject', documentIds: [ID] }).success).toBe(true)
    expect(DecideAgentChatChangesBody.safeParse({ decision: 'withdraw' }).success).toBe(false)
    expect(DecideAgentChatChangesBody.safeParse({}).success).toBe(false)
    expect(DecideAgentChatChangesBody.safeParse({ decision: 'accept', documentIds: [] }).success).toBe(false)
    expect(DecideAgentChatChangesBody.safeParse({ decision: 'accept', documentIds: ['not-an-id'] }).success).toBe(false)
    expect(DecideAgentChatChangesBody.safeParse({ decision: 'accept', documentIds: Array.from({ length: 201 }, () => ID) }).success).toBe(false)
    expect(DecideAgentChatChangesBody.safeParse({ decision: 'accept', suggestionIds: [ID] }).success).toBe(false)
    const route = SPECS_AGENT_CHAT_ROUTES['specs.agentChats.decideChanges']
    expect([route.maxBodyBytes, 'idempotency' in route ? route.idempotency : undefined]).toEqual([16_384, undefined])
  })

  test('the result: each document decided, refused or failed with a known code, and what was skipped and why', () => {
    const result = {
      decision: 'accept',
      documents: [
        { documentId: ID, outcome: 'decided', code: null, decided: [ID], skipped: [{ id: ID, reason: 'changed_after_proposal' }] },
        { documentId: ID, outcome: 'refused', code: 'document_locked', decided: [], skipped: [] },
        { documentId: ID, outcome: 'failed', code: 'unavailable', decided: [], skipped: [] },
      ],
    }
    expect(DecideAgentChatChangesResult.parse(result)).toEqual(result as never)
    expect([...AGENT_CHAT_DECIDE_CODES]).toEqual(['forbidden', 'document_locked', 'not_found', 'unavailable'])
    expect(DecideAgentChatChangesResult.safeParse({ ...result, documents: [{ ...result.documents[1], code: 'quota' }] }).success).toBe(false)
    expect(DecideAgentChatChangesResult.safeParse({ ...result, documents: [{ ...result.documents[0], skipped: [{ id: ID, reason: 'because' }] }] }).success).toBe(false)
  })
})

describe('GRN-2: the Questions card', () => {
  const ask = (questions: unknown[]) => SPECS_MCP_TOOLS.ask_questions.input.safeParse({ questions }).success
  const choice = (n: number, extra: Record<string, unknown> = {}) => ({ question: 'Which database?', options: Array.from({ length: n }, (_, i) => `Option ${i + 1}`), ...extra })

  test('the tool takes 1 to 8 questions, each free text or 2 to 6 options with at most one recommended', () => {
    expect(ask([{ question: 'What should the limit be?' }])).toBe(true)
    expect(ask([choice(2), choice(6, { recommended: 5, other: true })])).toBe(true)
    expect(ask(Array.from({ length: 8 }, () => choice(3)))).toBe(true)
    expect(ask([])).toBe(false)
    expect(ask(Array.from({ length: 9 }, () => choice(3)))).toBe(false)
    expect(ask([choice(1)])).toBe(false)
    expect(ask([choice(7)])).toBe(false)
    // the recommendation is one of the options, and goes with options only, as does the other box
    expect(ask([choice(3, { recommended: 3 })])).toBe(false)
    expect(ask([choice(3, { recommended: -1 })])).toBe(false)
    expect(ask([choice(3, { recommended: 1.5 })])).toBe(false)
    expect(ask([{ question: 'Free?', recommended: 0 }])).toBe(false)
    expect(ask([{ question: 'Free?', other: true }])).toBe(false)
    expect(ask([choice(3, { recommended: [0, 1] })])).toBe(false)
  })

  test('the tool limits the lengths and takes nothing else', () => {
    expect(ask([{ question: 'q'.repeat(AGENT_CHAT_LIMITS.questionChars) }])).toBe(true)
    expect(ask([{ question: 'q'.repeat(AGENT_CHAT_LIMITS.questionChars + 1) }])).toBe(false)
    expect(ask([{ question: '' }])).toBe(false)
    expect(ask([{ question: 'Which?', options: ['o'.repeat(AGENT_CHAT_LIMITS.optionChars), 'b'] }])).toBe(true)
    expect(ask([{ question: 'Which?', options: ['o'.repeat(AGENT_CHAT_LIMITS.optionChars + 1), 'b'] }])).toBe(false)
    expect(ask([{ question: 'Which?', options: ['', 'b'] }])).toBe(false)
    expect(ask([{ question: 'Which?', kind: 'choice' }])).toBe(false)
    expect(SPECS_MCP_TOOLS.ask_questions.input.safeParse({ questions: [{ question: 'Why?' }], chatId: ID }).success).toBe(false)
    expect(SPECS_MCP_TOOLS.ask_questions.access).toBe('read')
    expect(SPECS_MCP_TOOLS.ask_questions.chatOnly).toBe(true)
  })

  test('a stored question: ids q1 to q8 and a to f, a choice with its recommendation and other box, or free text', () => {
    const q: AgentChatQuestion = { id: 'q1', kind: 'choice', text: 'Which database?', options: [{ id: 'a', label: 'PostgreSQL' }, { id: 'b', label: 'SQLite' }], recommended: 'a', other: true }
    expect(AgentChatQuestion.parse(q)).toEqual(q)
    expect(AgentChatQuestion.parse({ id: 'q8', kind: 'text', text: 'Anything else?' })).toEqual({ id: 'q8', kind: 'text', text: 'Anything else?' })
    for (const id of ['q0', 'q9', 'Q1', 'q10', '1']) expect(AgentChatQuestion.safeParse({ ...q, id }).success).toBe(false)
    expect(AgentChatQuestion.safeParse({ ...q, recommended: 'g' }).success).toBe(false)
    expect(AgentChatQuestion.safeParse({ ...q, options: [{ id: 'a', label: 'One' }] }).success).toBe(false)
    expect(AgentChatQuestion.safeParse({ id: 'q1', kind: 'text', text: 'Why?', options: [] }).success).toBe(false)
    expect(AgentChatQuestions.safeParse([]).success).toBe(false)
    expect(AgentChatQuestions.safeParse(Array.from({ length: 9 }, (_, i) => ({ id: `q${(i % 8) + 1}`, kind: 'text', text: 'Why?' }))).success).toBe(false)
  })

  test('answers name the card, default to no skip and none, and limit their text and note to 2,000 code points', () => {
    expect(AgentChatAnswers.parse({ messageId: ID })).toEqual({ messageId: ID, skipped: false, answers: [] })
    const long = (n: number) => AgentChatAnswers.safeParse({ messageId: ID, answers: [{ questionId: 'q1', text: '😀'.repeat(n) }] }).success
    expect(long(AGENT_CHAT_LIMITS.answerChars)).toBe(true)
    expect(long(AGENT_CHAT_LIMITS.answerChars + 1)).toBe(false)
    expect(AgentChatAnswers.safeParse({ messageId: ID, note: 'n'.repeat(AGENT_CHAT_LIMITS.noteChars + 1) }).success).toBe(false)
    expect(AgentChatAnswers.safeParse({ messageId: 'x', skipped: true }).success).toBe(false)
    expect(AgentChatAnswers.safeParse({ messageId: ID, answers: Array.from({ length: 9 }, () => ({ questionId: 'q1', optionId: 'a' })) }).success).toBe(false)
    expect(AgentChatAnswers.safeParse({ messageId: ID, answers: [{ questionId: 'q1', optionId: 'z' }] }).success).toBe(false)
    expect(AgentChatAnswers.safeParse({ messageId: ID, answers: [{ questionId: 'q1', userId: ID }] }).success).toBe(false)
  })

  test('a send carries either text or answers, never both and never neither', () => {
    const send = (body: unknown) => SendAgentChatMessageBody.safeParse(body).success
    expect(send({ answers: { messageId: ID, skipped: true } })).toBe(true)
    expect(send({ answers: { messageId: ID, answers: [{ questionId: 'q1', optionId: 'a' }] }, context: null })).toBe(true)
    expect(send({ text: 'Use PostgreSQL', answers: { messageId: ID, skipped: true } })).toBe(false)
    expect(send({})).toBe(false)
    expect(send({ context: null })).toBe(false)
    // AGT-4's references go with a question's text, not with answers
    expect(send({ text: 'Use these', references: [{ kind: 'workItem', id: ID }] })).toBe(true)
    const both = SendAgentChatMessageBody.safeParse({ answers: { messageId: ID, skipped: true }, references: [{ kind: 'workItem', id: ID }] })
    expect([both.success, both.error?.issues.map((i) => [i.path.join('.'), i.message])]).toEqual([false, [['references', 'send references with a question, not with answers']]])
  })

  test('a message carries its card or its answers, and a chat says when it needs input', () => {
    const base = { id: ID, chatId: ID, text: 'Two designs fit.', status: 'done', errorCode: null, seq: 2, citations: [], proposals: [], toolsUnreachable: false, costUsd: 0.01, model: 'm', createdAt: AT, finishedAt: AT }
    const card = { ...base, role: 'agent', questions: [{ id: 'q1', kind: 'text', text: 'Why?' }] }
    expect(AgentChatMessage.parse(card)).toEqual(card as never)
    const answered = { ...base, role: 'person', costUsd: null, model: null, answers: { messageId: ID, skipped: false, answers: [{ questionId: 'q1', text: 'Because.' }] } }
    expect(AgentChatMessage.parse(answered)).toEqual(answered as never)
    const chat = { id: ID, projectId: ID, title: 'T', context: null, automation: null, messageCount: 2, streaming: false, needsInput: true, unread: false, pinnedAt: null, archivedAt: null, model: null, createdAt: AT, updatedAt: AT }
    expect(AgentChat.parse(chat)).toEqual(chat as never)
    const { needsInput: _, ...without } = chat
    expect(AgentChat.safeParse(without).success).toBe(false)
  })
})

describe('REG-4: the questions of a chat that nobody answered', () => {
  const question = (id: string) => ({ id, question: `Question ${id}?`, type: 'text' as const })
  const card = (id: string, ...ids: string[]) => ({ id, questions: ids.map(question) as unknown as AgentChatQuestion[] })
  const answers = (messageId: string, ...answered: string[]) => ({ id: `a-${messageId}`, answers: { messageId, answers: answered.map((questionId) => ({ questionId, text: 'x' })) } as unknown as AgentChatAnswers })
  const ids = (messages: Parameters<typeof unansweredQuestions>[0]) => unansweredQuestions(messages).map((q) => q.id)

  test('those a card was sent back without, in the order they were asked', () => {
    expect(ids([card('m1', 'q1', 'q2', 'q3'), answers('m1', 'q2'), { id: 'm2' }, card('m3', 'q4'), answers('m3')])).toEqual(['q1', 'q3', 'q4'])
  })

  test('none of a card that still waits, or that nobody sent back', () => {
    expect(ids([card('m1', 'q1'), { id: 'm2' }])).toEqual([])
    expect(ids([])).toEqual([])
    expect(ids([card('m1', 'q1'), answers('m1', 'q1')])).toEqual([])
    // answers of another card say nothing about this one
    expect(ids([card('m1', 'q1'), answers('m9')])).toEqual([])
  })
})

describe("AGT-5: a person's chat history", () => {
  test('the list leaves archived chats out unless asked for, with them or alone', () => {
    expect(AgentChatsQuery.parse({ archived: 'include' }).archived).toBe('include')
    expect(AgentChatsQuery.parse({ archived: 'only' }).archived).toBe('only')
    expect(AgentChatsQuery.safeParse({ archived: 'all' }).success).toBe(false)
  })

  test('Rename takes one to 200 characters (emoji count as one); Pin and Archive are booleans; something must change', () => {
    const ok = (body: unknown) => UpdateAgentChatBody.safeParse(body).success
    expect(ok({ title: 'Sign-in review' })).toBe(true)
    expect(ok({ title: '😀'.repeat(AGENT_CHAT_LIMITS.titleChars) })).toBe(true)
    expect(ok({ title: 'x'.repeat(AGENT_CHAT_LIMITS.titleChars + 1) })).toBe(false)
    expect(ok({ title: `  ${'x'.repeat(AGENT_CHAT_LIMITS.titleChars)}  ` })).toBe(true)
    expect(ok({ title: '' })).toBe(false)
    expect(ok({ title: ' \n ' })).toBe(false)
    expect(ok({ pinned: true })).toBe(true)
    expect(ok({ archived: false, title: 'T' })).toBe(true)
    expect(ok({})).toBe(false)
    expect(ok({ pinned: true, archived: true })).toBe(false)
    expect(ok({ pinned: true, archived: false })).toBe(true)
    expect(ok({ pinned: 'yes' })).toBe(false)
    expect(ok({ title: 'T', other: 1 })).toBe(false)
    expect(AGENT_CHAT_LIMITS.pinnedChats).toBe(10)
  })

  test('the download is Markdown and takes a time zone name', () => {
    const route = SPECS_AGENT_CHAT_ROUTES['specs.agentChats.export']
    expect(route.response).toEqual({ kind: 'stream', contentTypes: ['text/markdown'] })
    expect(route.query.safeParse({ timeZone: 'Asia/Kolkata' }).success).toBe(true)
    expect(route.query.safeParse({ timeZone: 'America/Argentina/Buenos_Aires' }).success).toBe(true)
    expect(route.query.safeParse({ timeZone: 'Etc/GMT+5' }).success).toBe(true)
    expect(route.query.safeParse({}).success).toBe(true)
    expect(route.query.safeParse({ timeZone: '<script>' }).success).toBe(false)
    expect(route.query.safeParse({ timeZone: 'x'.repeat(65) }).success).toBe(false)
  })
})

describe("AGT-4.2: a chat's files", () => {
  const SHA = 'a'.repeat(64)
  const body = (over: Record<string, unknown> = {}) => CreateAgentChatAttachmentBody.safeParse({ name: 'limits.md', contentType: 'text/markdown', sizeBytes: 10, sha256: SHA, ...over }).success

  test('an upload names the file, its type, its size up to 25 MB and its SHA-256; the route checks the type itself (415)', () => {
    expect(body()).toBe(true)
    expect(body({ sizeBytes: AGENT_CHAT_LIMITS.attachmentMaxBytes })).toBe(true)
    expect(AGENT_CHAT_LIMITS.attachmentMaxBytes).toBe(25 * 1024 * 1024)
    expect(body({ sizeBytes: 0 })).toBe(false)
    expect(body({ sha256: 'A'.repeat(64) })).toBe(false)
    expect(body({ sha256: 'a'.repeat(63) })).toBe(false)
    expect(body({ name: '' })).toBe(false)
    expect(body({ name: 'n'.repeat(201) })).toBe(false)
    expect(body({ extra: true })).toBe(false)
    for (const t of ['application/pdf', 'text/markdown', 'image/png', 'image/webp'] as const) expect(AGENT_CHAT_ATTACHMENT_TYPES).toContain(t)
    expect(AGENT_CHAT_ATTACHMENT_TYPES as readonly string[]).not.toContain('image/svg+xml')
  })

  test('a question sends at most 20 files, each once', () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `0193a1b2-0000-7000-8000-${String(i).padStart(12, '0')}`)
    const send = (attachmentIds: string[]) => SendAgentChatMessageBody.safeParse({ text: 'Read these', attachmentIds }).success
    expect(send(ids(20))).toBe(true)
    expect(send(ids(21))).toBe(false)
    expect(send([ID, ID])).toBe(false)
    expect(send(['not-an-id'])).toBe(false)
    expect(AGENT_CHAT_LIMITS.attachmentsPerMessage).toBe(20)
    // GRN-2's answers to a Questions card carry no files
    const withAnswers = SendAgentChatMessageBody.safeParse({ answers: { messageId: ID, skipped: true }, attachmentIds: [ID] })
    expect([withAnswers.success, withAnswers.error?.issues.map((i) => [i.path.join('.'), i.message])]).toEqual([false, [['attachmentIds', 'send files with a question, not with answers']]])
  })

  test('a file answers its status and a short reason code; a `file` citation names the file', () => {
    const file = { id: ID, chatId: ID, name: 'screen.png', contentType: 'image/png', sizeBytes: 10, status: 'ready', reason: null, width: 4, height: 3, messageId: null, createdAt: AT, readingReport: [] }
    expect(AgentChatAttachment.safeParse(file).success).toBe(true)
    expect(AgentChatAttachment.safeParse({ ...file, status: 'refused', reason: 'secret_in_attachment' }).success).toBe(true)
    expect(AgentChatAttachment.safeParse({ ...file, status: 'deleted' }).success).toBe(false)
    expect(AgentChatCitation.safeParse({ kind: 'file', marker: `[file:${ID}]`, attachmentId: ID, name: 'screen.png', contentType: 'image/png' }).success).toBe(true)
    expect(AgentChatCitation.safeParse({ kind: 'file', marker: `[file:${ID}]`, attachmentId: 'x', name: 'screen.png', contentType: 'image/png' }).success).toBe(false)
  })
})

describe('AGT-3: a skill chosen for a question, and the skills a message used', () => {
  test('a question chooses at most one skill, by id, and never with answers', () => {
    expect(SendAgentChatMessageBody.safeParse({ text: 'Review this', skillId: ID }).success).toBe(true)
    expect(SendAgentChatMessageBody.safeParse({ text: 'Review this', skillId: 'review-requirements' }).success).toBe(false)
    expect(SendAgentChatMessageBody.safeParse({ text: 'Review this', skillId: [ID] }).success).toBe(false)
    expect(SendAgentChatMessageBody.safeParse({ text: 'Review this', skillIds: [ID] }).success).toBe(false)
    const withAnswers = SendAgentChatMessageBody.safeParse({ answers: { messageId: ID, skipped: true }, skillId: ID })
    expect([withAnswers.success, withAnswers.error?.issues.map((i) => [i.path.join('.'), i.message])]).toEqual([false, [['skillId', 'choose a skill with a question, not with answers']]])
  })

  test('a message names its skills (deleted ones say so), at most 20; none: absent', () => {
    const base = { id: ID, chatId: ID, role: 'agent', text: 'Reviewed.', status: 'done', errorCode: null, seq: 2, citations: [], proposals: [], toolsUnreachable: false, costUsd: 0.01, model: 'm', createdAt: AT, finishedAt: AT }
    const skill = { id: ID, name: 'review-requirements', title: 'Review requirements', deleted: false }
    const used = { ...base, skills: [skill, { ...skill, deleted: true }] }
    expect(AgentChatMessage.parse(used)).toEqual(used as never)
    expect(AgentChatMessage.safeParse(base).success).toBe(true)
    expect(AGENT_CHAT_LIMITS.skillsPerMessage).toBe(20)
    expect(AgentChatMessage.safeParse({ ...base, skills: Array.from({ length: 21 }, () => skill) }).success).toBe(false)
    expect(AgentChatMessage.safeParse({ ...base, skills: [{ ...skill, deleted: undefined }] }).success).toBe(false)
    expect(AgentChatMessage.safeParse({ ...base, skills: [{ ...skill, text: 'the instructions' }] }).success).toBe(false)
  })
})

describe('AGT-6: a chat shared on a work item', () => {
  const summary = { id: ID, chatId: ID, item: { id: ID, key: 'NEX-12', title: 'Lock the account 🔒' }, title: 'Why 15 minutes?', messageCount: 1, sharedBy: null, sharedByName: null, sharedAt: AT, canUnshare: false }
  const message = { role: 'agent', text: 'Because.', status: 'done', citations: [], skills: ['Lockout rules'], createdAt: AT }

  test('the body names the item only, by key or id; nothing else is shared', () => {
    expect(ShareAgentChatBody.safeParse({ item: 'NEX-12' }).success).toBe(true)
    expect(ShareAgentChatBody.safeParse({ item: ID }).success).toBe(true)
    for (const bad of [{}, { item: 'nex 12' }, { item: 'NEX-12', everyone: true }, { item: 'NEX-12', people: [ID] }]) expect(ShareAgentChatBody.safeParse(bad).success).toBe(false)
    const r = SPECS_AGENT_CHAT_ROUTES['specs.agentChats.share']
    expect([r.idempotency, r.maxBodyBytes, r.status]).toEqual(['supported', 1024, 201])
  })

  test('a copy: finished messages only (no streaming), a deleted sharer as null, at most 20 an item in a list', () => {
    expect(SharedAgentChat.safeParse({ ...summary, messages: [message] }).success).toBe(true)
    expect(SharedAgentChat.safeParse({ ...summary, messages: [{ ...message, status: 'streaming' }] }).success).toBe(false)
    expect(SharedAgentChat.safeParse({ ...summary, messages: [{ ...message, text: 'x'.repeat(AGENT_CHAT_LIMITS.textChars + 1) }] }).success).toBe(false)
    expect(SharedAgentChatMessage.safeParse({ ...message, role: 'person', answers: { skipped: false, items: [{ question: 'How many?', answer: '5' }], note: null } }).success).toBe(true)
    expect(AGENT_CHAT_LIMITS.sharedChatsPerItem).toBe(20)
    expect(AGENT_CHAT_LIMITS.sharedChatChars).toBe(400_000)
  })
})

describe('AGT-7: the model of a chat', () => {
  test('a choice names a shared connection by its slug and one of its models, nothing else', () => {
    const ok = (v: unknown) => AgentChatModelChoice.safeParse(v).success
    expect(ok({ connection: 'fast', model: 'deepseek-chat' })).toBe(true)
    expect(ok({ connection: 'my-openai-2', model: 'openai/gpt-5.1-mini:latest' })).toBe(true)
    expect(ok({ connection: 'x'.repeat(40), model: 'm'.repeat(200) })).toBe(true)
    expect(ok({ connection: 'x'.repeat(41), model: 'm' })).toBe(false)
    expect(ok({ connection: 'fast', model: 'm'.repeat(201) })).toBe(false)
    expect(ok({ connection: 'Fast', model: 'm' })).toBe(false)
    expect(ok({ connection: 'org-fast', model: 'm' })).toBe(true) // a slug may start with org-: the server checks it is offered
    expect(ok({ connection: '', model: 'm' })).toBe(false)
    expect(ok({ connection: 'fast', model: '' })).toBe(false)
    expect(ok({ connection: 'fast', model: 'two words' })).toBe(false)
    expect(ok({ connection: 'fast', model: 'line\nbreak' })).toBe(false)
    expect(ok({ connection: 'fast', model: '模型😀' })).toBe(true)
    expect(ok({ connection: 'fast' })).toBe(false)
    expect(ok({ connection: 'fast', model: 'm', reasoning: 'high' })).toBe(false)
  })

  test('starting and updating a chat may name a model or the default (null); the model alone is a change', () => {
    const choice = { connection: 'fast', model: 'deepseek-chat' }
    expect(CreateAgentChatBody.safeParse({ model: choice }).success).toBe(true)
    expect(CreateAgentChatBody.safeParse({ model: null }).success).toBe(true)
    expect(CreateAgentChatBody.safeParse({ model: { connection: 'fast' } }).success).toBe(false)
    expect(UpdateAgentChatBody.safeParse({ model: choice }).success).toBe(true)
    expect(UpdateAgentChatBody.safeParse({ model: null }).success).toBe(true)
    expect(UpdateAgentChatBody.safeParse({ model: choice, title: 'T' }).success).toBe(true)
    expect(UpdateAgentChatBody.safeParse({ model: 'deepseek-chat' }).success).toBe(false)
    expect(UpdateAgentChatBody.safeParse({}).success).toBe(false)
  })

  test('a chat carries its model; an answer made with the default instead says so', () => {
    const chat = { id: ID, projectId: ID, title: 'T', context: null, automation: null, messageCount: 0, streaming: false, needsInput: false, unread: false, pinnedAt: null, archivedAt: null, model: { connection: 'fast', model: 'deepseek-chat' }, createdAt: AT, updatedAt: AT }
    expect(AgentChat.parse(chat)).toEqual(chat as never)
    const { model: _, ...without } = chat
    expect(AgentChat.safeParse(without).success).toBe(false)
    const answer = { id: ID, chatId: ID, role: 'agent', text: 'Done.', status: 'done', errorCode: null, seq: 2, citations: [], proposals: [], toolsUnreachable: false, costUsd: 0.01, model: 'claude-x', createdAt: AT, finishedAt: AT }
    expect(AgentChatMessage.safeParse({ ...answer, modelFallback: true }).success).toBe(true)
    expect(AgentChatMessage.safeParse({ ...answer, modelFallback: false }).success).toBe(false)
    expect(AgentChatMessage.parse(answer)).not.toHaveProperty('modelFallback')
  })

  test('the models: a default (or none) and the models a chat may name', () => {
    const models = {
      default: { connection: 'main', connectionName: 'Main', model: 'claude-x' },
      models: [
        { connection: 'fast', connectionName: 'Fast 快', model: 'deepseek-chat' },
        { connection: 'main', connectionName: 'Main', model: 'claude-x' },
      ],
    }
    expect(AgentModels.parse(models)).toEqual(models)
    expect(AgentModels.safeParse({ default: null, models: [] }).success).toBe(true)
    expect(AgentModels.safeParse({ default: { ...models.default, model: null }, models: [] }).success).toBe(true)
    expect(AgentModels.safeParse({ models: [] }).success).toBe(false)
    expect(AgentModels.safeParse({ default: null, models: [{ connection: 'fast', model: 'x' }] }).success).toBe(false)
    const route = SPECS_AGENT_CHAT_ROUTES['specs.agentModels.list']
    expect(route.params.safeParse({ orgId: ID, projectId: ID }).success).toBe(true)
    expect(route.params.safeParse({ orgId: ID, projectId: 'p' }).success).toBe(false)
  })
})

describe('TST-7: a chat on a bug, and a proposal that updates a case or names the bug', () => {
  const one = { title: 'Dark mode stays fixed', steps: [{ action: 'Reload', expected: 'It stays dark' }], criteria: [] }
  const base = { id: 'p1', kind: 'test_cases', summary: 'Covers BUG-4', specId: null, specTitle: null, cases: [one], applied: null }

  test("a bug of the project's Tests is a context of its own", () => {
    expect(AGENT_CHAT_CONTEXT_KINDS).toContain('testBug')
    expect(CreateAgentChatBody.safeParse({ context: { kind: 'testBug', bugId: ID } }).success).toBe(true)
    expect(CreateAgentChatBody.safeParse({ context: { kind: 'testBug', bugId: 'BUG-4' } }).success).toBe(false)
    expect(CreateAgentChatBody.safeParse({ context: { kind: 'testBug', bugId: ID, caseId: ID } }).success).toBe(false)
  })

  test('update names the case as it was when proposed; bug names the bug; both are optional and strict', () => {
    expect(AgentChatProposal.safeParse(base).success).toBe(true)
    const update = { caseId: ID, number: 7, version: 3, title: 'Dark mode 🌙' }
    const bug = { id: ID, number: 4 }
    expect(AgentChatProposal.parse({ ...base, update, bug })).toMatchObject({ update, bug })
    expect(AgentChatProposal.safeParse({ ...base, update: { ...update, version: 0 } }).success).toBe(false)
    expect(AgentChatProposal.safeParse({ ...base, update: { ...update, extra: 1 } }).success).toBe(false)
    expect(AgentChatProposal.safeParse({ ...base, bug: { id: 'BUG-4', number: 4 } }).success).toBe(false)
    expect(AgentChatProposal.safeParse({ ...base, bug: { id: ID, number: 0 } }).success).toBe(false)
  })

  test("propose_test_cases takes update and bug by key or id, and refuses other keys", () => {
    const input = SPECS_MCP_TOOLS.propose_test_cases.input
    const args = { cases: [{ title: 'x', steps: [{ action: 'a', expected: 'b' }], criteria: [] }], summary: 'One case' }
    for (const extra of [{}, { update: 'TC-7' }, { update: 'tc-7' }, { update: ID }, { bug: 'BUG-4' }, { bug: ID }, { update: 'TC-7', bug: 'BUG-4' }]) {
      expect(input.safeParse({ ...args, ...extra }).success).toBe(true)
    }
    for (const extra of [{ update: 'BUG-4' }, { update: 'TC-0' }, { bug: 'TC-4' }, { bug: 'BUG-' }]) expect(input.safeParse({ ...args, ...extra }).success).toBe(false)
  })
})

describe('AGT-9: a message sent while the agent answers', () => {
  const ok = (body: Record<string, unknown>) => SendAgentChatMessageBody.safeParse(body).success

  test('a question may be queued (with its passages, files and skill) or steered (text only)', () => {
    expect(ok({ text: 'And the mobile app?', delivery: 'queue' })).toBe(true)
    expect(ok({ text: 'And the mobile app?', delivery: 'queue', references: [{ kind: 'workItem', id: ID }], attachmentIds: [ID], skillId: ID })).toBe(true)
    expect(ok({ text: 'Keep it short', delivery: 'steer' })).toBe(true)
    expect(ok({ text: 'Keep it short', delivery: 'later' })).toBe(false)
    expect(ok({ text: 'Keep it short', delivery: '' })).toBe(false)
    for (const extra of [{ attachmentIds: [ID] }, { skillId: ID }, { references: [{ kind: 'workItem', id: ID }] }, { context: { kind: 'workItem', itemId: ID } }, { context: null }]) {
      const parsed = SendAgentChatMessageBody.safeParse({ text: 'Keep it short', delivery: 'steer', ...extra })
      expect(parsed.success).toBe(false)
      expect(parsed.error?.issues.some((i) => i.message === 'a steer is text only')).toBe(true)
    }
  })

  test('answers to a Questions card never wait or steer', () => {
    const answers = { messageId: ID, skipped: true }
    expect(SendAgentChatMessageBody.safeParse({ answers }).success).toBe(true)
    for (const delivery of ['queue', 'steer']) expect(ok({ answers, delivery })).toBe(false)
  })

  test('a waiting message: status queued with its delivery and the time it was sent; a steer names its answer', () => {
    const base = { id: ID, chatId: ID, role: 'person', text: 'And the mobile app?', errorCode: null, seq: 4, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: null }
    expect(AgentChatMessage.safeParse({ ...base, status: 'queued', delivery: 'queue', queuedAt: AT }).success).toBe(true)
    expect(AgentChatMessage.safeParse({ ...base, status: 'done', delivery: 'steer', steeredInto: ID, queuedAt: AT, finishedAt: AT }).success).toBe(true)
    expect(AgentChatMessage.safeParse({ ...base, status: 'failed', errorCode: 'limit_reached', delivery: 'queue', queuedAt: AT }).success).toBe(true)
    expect(AgentChatMessage.safeParse({ ...base, status: 'steering' }).success).toBe(false)
    expect(AgentChatMessage.safeParse({ ...base, status: 'queued', delivery: 'push' }).success).toBe(false)
    expect(AgentChatMessage.safeParse({ ...base, status: 'queued', steeredInto: 'x' }).success).toBe(false)
  })

  test('the send says what it did; at most three messages wait in a chat', () => {
    const message = { id: ID, chatId: ID, role: 'agent', text: '', status: 'streaming', errorCode: null, seq: 5, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: null }
    const sent = (delivered: unknown) => SentAgentChatMessage.safeParse({ messageId: ID, question: { ...message, role: 'person', status: 'queued' }, answer: message, delivered }).success
    for (const d of ['started', 'queued', 'steered', undefined]) expect(sent(d)).toBe(true)
    expect(sent('waiting')).toBe(false)
    expect(AGENT_CHAT_LIMITS.queuedPerChat).toBe(3)
  })

  test('removing a waiting message: DELETE with three ids, 204', () => {
    const route = SPECS_AGENT_CHAT_ROUTES['specs.agentChats.removeQueued']
    expect(route.params.safeParse({ orgId: ID, chatId: ID, messageId: ID }).success).toBe(true)
    expect(route.params.safeParse({ orgId: ID, chatId: ID, messageId: 'm' }).success).toBe(false)
    expect(route.params.safeParse({ orgId: ID, chatId: ID }).success).toBe(false)
  })
})

describe('GRN-7: Plan first', () => {
  const ok = (body: Record<string, unknown>) => SendAgentChatMessageBody.safeParse(body).success

  test('a question may be Plan first, queued too; planOnly is a boolean', () => {
    expect(ok({ text: 'Plan the recovery codes', planOnly: true })).toBe(true)
    expect(ok({ text: 'Plan the recovery codes', planOnly: false })).toBe(true)
    expect(ok({ text: 'Plan the recovery codes', planOnly: true, delivery: 'queue', skillId: ID, references: [{ kind: 'workItem', id: ID }] })).toBe(true)
    for (const planOnly of ['true', 1, null]) expect(ok({ text: 'Plan it', planOnly })).toBe(false)
  })

  test('never with answers (the answers to a plan carry the pick out), never in a steer; false is no plan', () => {
    const answers = { messageId: ID, answers: [{ questionId: 'q1', optionId: 'a' }] }
    const withAnswers = SendAgentChatMessageBody.safeParse({ answers, planOnly: true })
    expect(withAnswers.success).toBe(false)
    expect(withAnswers.error?.issues.map((i) => i.path.join('.'))).toEqual(['planOnly'])
    expect(ok({ answers, planOnly: false })).toBe(true)
    const steer = SendAgentChatMessageBody.safeParse({ text: 'Keep it short', delivery: 'steer', planOnly: true })
    expect(steer.success).toBe(false)
    expect(steer.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['planOnly', 'a steer is text only']])
    expect(ok({ text: 'Keep it short', delivery: 'steer', planOnly: false })).toBe(true)
  })

  test('a message is marked planOnly: true or not at all', () => {
    const base = { id: ID, chatId: ID, role: 'person', text: 'Plan it', status: 'done', errorCode: null, seq: 1, citations: [], proposals: [], toolsUnreachable: false, costUsd: null, model: null, createdAt: AT, finishedAt: AT }
    expect(AgentChatMessage.safeParse({ ...base, planOnly: true }).success).toBe(true)
    expect(AgentChatMessage.safeParse(base).success).toBe(true)
    expect(AgentChatMessage.safeParse({ ...base, planOnly: false }).success).toBe(false)
  })
})
