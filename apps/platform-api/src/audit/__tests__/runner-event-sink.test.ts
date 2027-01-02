/**
 * auditRunnerEventSink without PostgreSQL (PLT-10 step 1): which runner events become audit rows and what the row
 * keeps. The row in a real database: test/audit-sink.integration.ts.
 */
import { describe, expect, test } from 'bun:test'
import type { AuditEventInput as WriterInput, AuditWriter, OrgTx, Tx } from '@nexgile/db'
import { fakeDb, fakeFileReader } from '../../../test/helpers/fake-db.ts'
import { AUDIT_RUNNER_EVENT_TYPES, auditRunnerEventSink, type RunnerEvent } from '../runner-event-sink.ts'
import { createAuditSink } from '../sink.ts'

const ORG = '00000000-0000-7000-8000-00000000000a'
const WS = '0192f1a0-0000-7000-8000-0000000000aa'
const USER = '01a2273d-97a2-7000-9e62-918f72541c7c'
const EVENT = '01a2273d-97a2-7000-9e62-918f72541c7d'

function setup() {
  const rows: Array<{ row: WriterInput; tx?: Tx }> = []
  const writer: AuditWriter = { record: async (row, tx) => (rows.push({ row, tx }), 'id'), recordAll: async (all, tx) => all.map((row) => (rows.push({ row, tx }), 'id')) }
  const tx = { orgId: ORG, sql: (() => {}) as never, named: (() => {}) as never, fragment: (() => {}) as never, ...fakeFileReader } as OrgTx
  const sink = auditRunnerEventSink(createAuditSink({ db: fakeDb(), env: 'test', writer }))
  const ctx = { orgId: ORG, workspaceId: WS, runnerInstanceId: 'ri_1', tx }
  return { rows, sink, ctx, tx }
}

const trusted = (overrides: Partial<RunnerEvent> = {}): RunnerEvent => ({
  id: EVENT,
  type: 'repository.trusted',
  at: '2026-11-29T12:00:00.000Z',
  userId: USER,
  data: { repository: 'acme/app', commitSha: 'a'.repeat(40), path: '/workspace/app', token: 'ghs_never', by: USER },
  ...overrides,
})

describe('auditRunnerEventSink', () => {
  test("repository.trusted becomes a row with actor.type runner and the event's userId, in the event's transaction", async () => {
    const { rows, sink, ctx, tx } = setup()
    await sink(trusted(), ctx)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.tx).toBe(tx)
    expect(rows[0]!.row).toMatchObject({
      orgId: ORG,
      actorType: 'runner',
      actorId: USER,
      action: 'repository.trusted',
      targetType: 'workspace',
      targetId: WS,
      outcome: 'success',
    })
    // Only the listed data fields are kept: never a token or anything else the runner sent.
    expect(rows[0]!.row.details).toEqual({ runner_event_id: EVENT, runner_instance_id: 'ri_1', repository: 'acme/app', commit: 'a'.repeat(40), path: '/workspace/app' })
  })

  test('the organisation and workspace come from the credential context, never from the event', async () => {
    const { rows, sink, ctx } = setup()
    await sink(trusted({ data: { repository: 'acme/app', orgId: 'other', workspaceId: 'other' } }), ctx)
    expect([rows[0]!.row.orgId, rows[0]!.row.targetId]).toEqual([ORG, WS])
  })

  test('without a userId the actor id is null; repository.untrusted keeps its reason', async () => {
    const { rows, sink, ctx } = setup()
    await sink(trusted({ type: 'repository.untrusted', userId: null, data: { repository: 'acme/app', reason: 'record_mismatch' } }), ctx)
    expect(rows[0]!.row).toMatchObject({ actorType: 'runner', actorId: null, action: 'repository.untrusted' })
    expect(rows[0]!.row.details).toMatchObject({ reason: 'record_mismatch' })
  })

  test('event types it does not handle (thread.finished, unknown ones) write nothing', async () => {
    const { rows, sink, ctx } = setup()
    for (const type of ['thread.finished', 'usage.ai_tokens', 'org.created', 'something.new']) await sink(trusted({ type }), ctx)
    expect(rows).toHaveLength(0)
    expect([...AUDIT_RUNNER_EVENT_TYPES]).toEqual([
      'repository.trusted', 'repository.untrusted', 'llm_connection.saved', 'llm_connection.deleted',
      'browser_secret.set', 'browser_secret.deleted', 'browser_project_file.approved', 'browser_project_file.revoked',
      'setup.taken', 'setup.keys_saved', 'setup.commands_allowed',
    ])
  })

  test('RUN-11: llm_connection.saved and .deleted keep the slug, provider type, access method and host, and nothing else of data', async () => {
    const { rows, sink, ctx } = setup()
    await sink(trusted({ type: 'llm_connection.saved', data: { slug: 'pi-api-key', providerType: 'pi', authType: 'api_key', host: 'api.deepseek.com', apiKey: 'sk-should-never-be-kept' } }), ctx)
    await sink(trusted({ type: 'llm_connection.deleted', data: { slug: 'anthropic-api', providerType: 'anthropic', authType: 'api_key' } }), ctx)
    expect(rows.map(r => r.row.action)).toEqual(['llm_connection.saved', 'llm_connection.deleted'])
    expect(rows[0]!.row).toMatchObject({ actorType: 'runner', targetType: 'workspace', targetId: WS })
    expect(rows[0]!.row.details).toEqual({ runner_event_id: EVENT, runner_instance_id: 'ri_1', slug: 'pi-api-key', provider_type: 'pi', access_method: 'api_key', host: 'api.deepseek.com' })
    expect(rows[1]!.row.details).toEqual({ runner_event_id: EVENT, runner_instance_id: 'ri_1', slug: 'anthropic-api', provider_type: 'anthropic', access_method: 'api_key' })
    expect(JSON.stringify(rows.map(r => r.row.details))).not.toContain('sk-should')
  })

  test('CLI-9: setup.taken keeps how many of each kind, never a name; keys and commands only that it was done', async () => {
    const { rows, sink, ctx } = setup()
    await sink(trusted({ type: 'setup.taken', data: { kinds: 'command 4, hook 1', names: 'fix, ship' } }), ctx)
    await sink(trusted({ type: 'setup.keys_saved', data: { value: 'Key-42' } }), ctx)
    await sink(trusted({ type: 'setup.commands_allowed', data: {} }), ctx)
    expect(rows.map(r => r.row.action)).toEqual(['setup.taken', 'setup.keys_saved', 'setup.commands_allowed'])
    expect(rows.map(r => r.row.details)).toEqual([{ kinds: 'command 4, hook 1' }, {}, {}].map(own => ({ runner_event_id: EVENT, runner_instance_id: 'ri_1', ...own })))
  })

  test('RUN-18: browser_secret.* keep the test account\'s key name, browser_project_file.* the path and content hash, never a value or content', async () => {
    const { rows, sink, ctx } = setup()
    await sink(trusted({ type: 'browser_secret.set', data: { testAccount: 'staging-admin', value: 'Stg-Value-42' } }), ctx)
    await sink(trusted({ type: 'browser_secret.deleted', data: { testAccount: 'staging-admin' } }), ctx)
    await sink(trusted({ type: 'browser_project_file.approved', data: { repository: 'acme/app', path: '.nexgile/browser.json', contentHash: 'a'.repeat(64), content: '{"environments":{}}' } }), ctx)
    await sink(trusted({ type: 'browser_project_file.revoked', data: { path: '.nexgile/browser.json', contentHash: 'b'.repeat(64) } }), ctx)
    expect(rows.map(r => r.row.action)).toEqual(['browser_secret.set', 'browser_secret.deleted', 'browser_project_file.approved', 'browser_project_file.revoked'])
    expect(rows[0]!.row).toMatchObject({ actorType: 'runner', targetType: 'workspace', targetId: WS })
    expect(rows[0]!.row.details).toEqual({ runner_event_id: EVENT, runner_instance_id: 'ri_1', test_account: 'staging-admin' })
    expect(rows[1]!.row.details).toEqual({ runner_event_id: EVENT, runner_instance_id: 'ri_1', test_account: 'staging-admin' })
    expect(rows[2]!.row.details).toEqual({ runner_event_id: EVENT, runner_instance_id: 'ri_1', repository: 'acme/app', path: '.nexgile/browser.json', content_hash: 'a'.repeat(64) })
    expect(rows[3]!.row.details).toEqual({ runner_event_id: EVENT, runner_instance_id: 'ri_1', path: '.nexgile/browser.json', content_hash: 'b'.repeat(64) })
    const stored = JSON.stringify(rows.map(r => r.row.details))
    expect(stored).not.toContain('Stg-Value-42')
    expect(stored).not.toContain('environments')
  })

  test('a data value that breaks the schema fails the event (PLT-15 then rejects it as invalid_data)', async () => {
    const { sink, ctx } = setup()
    await expect(sink(trusted({ data: { repository: 'x'.repeat(201) } }), ctx)).rejects.toThrow('repository')
  })
})
