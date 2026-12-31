/**
 * AUT-4 (#2351) on PostgreSQL: the routes of the check of a task: who may, with a session, a personal token and a service token; what is refused and with which
 * field; what the audit log keeps; "Try with the last ten" with a sentence and with a script. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { TaskCheckRead, TaskCheckTried, TaskOverview, type TaskCheckSettings } from '@nexgile/platform-client'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startStackFakeLlm, type StackFakeLlm } from '../../../../../../infra/dev/fake-llm.ts'
import { callWith, mintToken, type MintedToken } from '../../../../test/helpers/api-tokens.ts'
import { auditRows } from '../../../../test/helpers/audit-rows.ts'
import type { Answer, Person } from '../../../../test/helpers/two-orgs.ts'
import { RunnerCallError } from '../../../modules/runners/call-runner.ts'
import { startsWorld, task, type StartsWorld } from '../../task-starts/__tests__/world.ts'
import { CHECK_JOB } from '../plan.ts'

setDefaultTimeout(60_000)

let s: StartsWorld
let llm: StackFakeLlm
beforeAll(async () => {
  llm = await startStackFakeLlm()
  s = await startsWorld('aut4r', { config: { directModelFakeUrl: llm.baseUrl } })
  await s.w.t.admin`
    insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, models, default_model, key_ciphertext, key_last4)
    values (${Bun.randomUUIDv7()}, ${s.A}, 'made-up', 'Made up', 'pi_compat', 'deepseek', ${['deepseek-v4-flash']}::jsonb, 'deepseek-v4-flash', ${Buffer.from('x')}, 'abcd')`
}, 120_000)
afterAll(async () => {
  await s?.close()
  await llm?.close()
})

const SENTENCE = { kind: 'sentence', sentence: 'Only when customers cannot checkout', model: null, monthUsd: null, notSure: 'ask', failed: 'ask' } as const satisfies TaskCheckSettings
const SCRIPT = { kind: 'script', script: 'checks/severity.ts', network: false, notSure: 'skip', failed: 'skip' } as const satisfies TaskCheckSettings
const ask = (who: Person | null, method: string, ws: string, rest: string, body?: unknown, orgId = s.A) => s.call(who, method, s.path(ws, 't1', rest, orgId), body)
const problemOf = (a: Answer) => [a.status, a.body.error?.code, a.body.error?.details?.reason ?? (a.body.error?.details as Array<{ path: string }> | undefined)?.map?.((d) => d.path)]
async function fresh(check: TaskCheckSettings | null = null) {
  const ws = await s.workspace()
  await s.tell(ws, [task('t1', { uses: ['title'] })])
  const url = await s.address(ws, 't1')
  if (check) expect((await ask(s.P.owner, 'PUT', ws, '/check', { version: null, check })).status).toBe(200)
  return { ws, url }
}
/** A message that asks a person. */
async function asking() {
  const { ws, url } = await fresh(SENTENCE)
  await s.send(url, { title: 'Customers say hello' })
  await s.jobs(CHECK_JOB)
  const [m] = TaskOverview.parse((await ask(s.P.owner, 'GET', ws, '')).body).messages
  expect(m!.state).toBe('asking')
  return { ws, id: m!.id }
}

describe('who may', () => {
  test('the owner sets the check; an editor answers its questions; readers see it; nobody of another organisation gets a hint', async () => {
    const { ws, id } = await asking()
    const all: Array<[string, string, unknown, Record<string, number>]> = [
      ['GET', '/check', undefined, { owner: 200, editor: 403, viewer: 403, admin: 403, none: 403, outsider: 404 }],
      ['PUT', '/check', { version: 1, check: SCRIPT }, { owner: 200, editor: 403, viewer: 403, admin: 403, none: 403, outsider: 404 }],
      ['POST', '/check/try', { check: SENTENCE }, { owner: 200, editor: 403, viewer: 403, admin: 403, none: 403, outsider: 404 }],
      ['POST', `/messages/${id}/decide`, { run: false }, { editor: 200, viewer: 403, admin: 403, none: 403, outsider: 404, owner: 200 }],
      ['DELETE', '/check', undefined, { owner: 200, editor: 403, viewer: 403, admin: 403, none: 403, outsider: 404 }],
    ]
    for (const [method, rest, body, expected] of all) {
      const got: Record<string, number> = {}
      // whoever may comes last, so that there is still something to do
      for (const who of Object.keys(expected).sort((a, b) => expected[b]! - expected[a]!) as Array<keyof StartsWorld['P']>) got[who] = (await ask(s.P[who], method, ws, rest, body)).status
      expect([method, rest, got]).toEqual([method, rest, expected])
      expect((await ask(null, method, ws, rest, body)).status).toBe(401)
      expect((await ask(s.P.outsider, method, ws, rest, body, s.B)).status).toBe(404)
      expect((await s.call(s.P.owner, method, s.path(ws, 'gone', rest), body)).status).toBe(404)
    }
    const { ws: other } = await fresh(SENTENCE)
    expect(TaskOverview.parse((await ask(s.P.viewer, 'GET', other, '')).body).check!.settings).toEqual(SENTENCE)
  })

  test('with a token: its scopes decide', async () => {
    const { ws, id } = await asking()
    const by = (token: MintedToken, method: string, rest: string, body?: unknown) => callWith(s.app, token, method, s.path(ws, 't1', rest), body)
    const read = await mintToken(s.w, s.A, s.P.owner, ['workspaces:read'])
    for (const [method, rest, body] of [['GET', '/check'], ['PUT', '/check', { version: 1, check: SCRIPT }], ['POST', '/check/try', { check: SENTENCE }], ['DELETE', '/check'], ['POST', `/messages/${id}/decide`, { run: true }]] as const) {
      const refused = await by(read, method, rest, body)
      expect(refused.status).toBe(403)
      expect(refused.text).toContain('workspaces:write')
    }
    const write = await mintToken(s.w, s.A, s.P.owner, ['workspaces:write'])
    expect(TaskCheckRead.parse((await by(write, 'GET', '/check')).body)).toMatchObject({ check: { version: 1 }, models: ['deepseek-v4-flash'] })
    expect((await by(write, 'PUT', '/check', { version: 1, check: SCRIPT })).status).toBe(200)
    const rows = (await auditRows(s.w.t.admin, s.A, 'workspace.task_check_changed')).filter((r) => r.target_id === ws)
    expect(rows.map((r) => r.actor_type)).toEqual(['api_token'])
    const service = await mintToken(s.w, s.A, s.P.owner, ['workspaces:write'], { service: 'admin' })
    expect((await by(service, 'PUT', '/check', { version: 2, check: SENTENCE })).status).toBe(403)
    expect((await by(service, 'POST', `/messages/${id}/decide`, { run: true })).status).toBe(403)
  })

  test('a person who lost their place decides nothing more', async () => {
    const { ws, id } = await asking()
    await s.w.t.admin`delete from workspace_access where workspace_id = ${ws} and user_id = ${s.P.editor.userId}`
    expect((await ask(s.P.editor, 'POST', ws, `/messages/${id}/decide`, { run: true })).status).toBe(403)
    expect((await s.messages(ws, 't1'))[0]!.state).toBe('asking')
  })

  test('with the switch off there is no such route', async () => {
    const { ws, id } = await asking()
    await s.flag(false)
    try {
      for (const [method, rest, body] of [['GET', '/check'], ['PUT', '/check', { version: 1, check: SCRIPT }], ['POST', '/check/try', { check: SENTENCE }], ['DELETE', '/check'], ['POST', `/messages/${id}/decide`, { run: true }]] as const) expect([rest, (await ask(s.P.owner, method, ws, rest, body)).body.error.code]).toEqual([rest, 'feature_disabled'])
    } finally {
      await s.flag(true)
    }
  })
})

describe('what is refused', () => {
  test('a body with a wrong field names it, and nothing changes', async () => {
    const { ws } = await fresh(SENTENCE)
    const wrong: Array<[unknown, string]> = [
      [{}, 'body'],
      [{ version: 1 }, 'body.check'],
      [{ version: '1', check: SENTENCE }, 'body.version'],
      [{ version: 1, check: { ...SENTENCE, kind: 'magic' } }, 'body.check.kind'],
      [{ version: 1, check: { ...SENTENCE, sentence: '   ' } }, 'body.check.sentence'],
      [{ version: 1, check: { ...SENTENCE, sentence: 'x'.repeat(1_001) } }, 'body.check.sentence'],
      [{ version: 1, check: { ...SENTENCE, sentence: 'Only \u202ewhen' } }, 'body.check.sentence'],
      [{ version: 1, check: { ...SENTENCE, monthUsd: -1 } }, 'body.check.monthUsd'],
      [{ version: 1, check: { ...SENTENCE, failed: 'run' } }, 'body.check.failed'],
      [{ version: 1, check: { ...SENTENCE, model: 'a-model-of-nobody' } }, 'body.check.model'],
      [{ version: 1, check: { ...SENTENCE, more: 1 } }, 'body.check'],
      ...['/etc/passwd', '../x.ts', 'a/../../x.ts', '~/x.ts', 'C:/x.ts', 'a\\b.ts', 'check.rb', 'check', '.ts', 'checks/.sh', 'a\nb.ts', ''].map((path) => [{ version: 1, check: { ...SCRIPT, script: path } }, 'body.check.script'] as [unknown, string]),
      [{ version: 1, check: { ...SCRIPT, network: 'yes' } }, 'body.check.network'],
    ]
    for (const [body, path] of wrong) {
      const answer = await ask(s.P.owner, 'PUT', ws, '/check', body)
      expect([body, answer.status]).toEqual([body, 400])
      expect([body, (answer.body.error.details as Array<{ path: string }>).some((d) => d.path.startsWith(path))]).toEqual([body, true])
    }
    for (const body of [{}, { run: 'yes' }, { run: true, more: 1 }]) expect((await ask(s.P.owner, 'POST', ws, `/messages/${Bun.randomUUIDv7()}/decide`, body)).status).toBe(400)
    expect((await ask(s.P.owner, 'POST', ws, '/check/try', { check: { ...SENTENCE, sentence: '' } })).status).toBe(400)
    expect((await ask(s.P.owner, 'GET', ws, '/check')).body.check).toMatchObject({ version: 1, settings: SENTENCE })
  })

  test('an old page is told that somebody was faster, also when the check is gone or new', async () => {
    const { ws } = await fresh()
    expect(problemOf(await ask(s.P.owner, 'PUT', ws, '/check', { version: 1, check: SENTENCE }))).toEqual([409, 'stale', undefined])
    expect((await ask(s.P.owner, 'PUT', ws, '/check', { version: null, check: SENTENCE })).status).toBe(200)
    expect((await ask(s.P.owner, 'PUT', ws, '/check', { version: null, check: SCRIPT })).body.error.code).toBe('stale')
    expect((await ask(s.P.owner, 'GET', ws, '/check')).body.check.settings).toEqual(SENTENCE)
  })

  test('no model for the organisation: a sentence cannot be saved or tried, a script can', async () => {
    const { ws } = await fresh()
    await s.w.t.admin`update org_ai_connections set workspace_scope = 'none' where org_id = ${s.A}`.catch(async () => void (await s.w.t.admin`delete from org_ai_connections where org_id = ${s.A}`))
    try {
      expect((await ask(s.P.owner, 'GET', ws, '/check')).body.models).toEqual([])
      expect(problemOf(await ask(s.P.owner, 'PUT', ws, '/check', { version: null, check: SENTENCE }))).toEqual([409, 'conflict', 'no_model'])
      expect(problemOf(await ask(s.P.owner, 'POST', ws, '/check/try', { check: SENTENCE }))).toEqual([409, 'conflict', 'no_model'])
      expect((await ask(s.P.owner, 'PUT', ws, '/check', { version: null, check: SCRIPT })).status).toBe(200)
    } finally {
      await s.w.t.admin`delete from org_ai_connections where org_id = ${s.A}`
      await s.w.t.admin`
        insert into org_ai_connections (id, org_id, slug, name, provider_type, preset_id, models, default_model, key_ciphertext, key_last4)
        values (${Bun.randomUUIDv7()}, ${s.A}, 'made-up', 'Made up', 'pi_compat', 'deepseek', ${['deepseek-v4-flash']}::jsonb, 'deepseek-v4-flash', ${Buffer.from('x')}, 'abcd')`
    }
  })
})

test('the audit log has who set, changed and took away the check, and never a word of it', async () => {
  const { ws } = await fresh(SENTENCE)
  await ask(s.P.owner, 'PUT', ws, '/check', { version: 1, check: { ...SENTENCE, sentence: 'Only when it rains', notSure: 'run', monthUsd: 3 } })
  await ask(s.P.owner, 'PUT', ws, '/check', { version: 2, check: { ...SCRIPT, network: true } })
  await ask(s.P.owner, 'DELETE', ws, '/check')
  const rows = (await Promise.all(['added', 'changed', 'removed'].map((what) => auditRows(s.w.t.admin, s.A, `workspace.task_check_${what}`)))).flat().filter((r) => r.target_id === ws)
  expect(rows.map((r) => [r.action, r.actor_id, r.details])).toEqual([
    ['workspace.task_check_added', s.P.owner.userId, { task_id: 't1', kind: 'sentence', not_sure: 'ask', failed: 'ask' }],
    ['workspace.task_check_changed', s.P.owner.userId, { task_id: 't1', kind: 'sentence', not_sure: 'run', failed: 'ask', changed: ['month_usd', 'not_sure', 'sentence'] }],
    ['workspace.task_check_changed', s.P.owner.userId, { task_id: 't1', kind: 'script', not_sure: 'skip', failed: 'skip', network: true, changed: ['failed', 'kind', 'network', 'not_sure', 'script'] }],
    ['workspace.task_check_removed', s.P.owner.userId, { task_id: 't1', kind: 'script' }],
  ])
})

describe('Try with the last ten', () => {
  const tried = async (ws: string, check: TaskCheckSettings) => TaskCheckTried.parse((await ask(s.P.owner, 'POST', ws, '/check/try', { check })).body)
  const counts = async (ws: string) => (await s.w.t.admin`select (select count(*)::int from cowork_task_messages where workspace_id = ${ws}) as messages, (select count(*)::int from jobs where payload->>'workspaceId' = ${ws}) as jobs, (select count(*)::int from audit_events where org_id = ${s.A}) as audits`)[0] as unknown

  test('a sentence about the latest ten that came in, the newest first, with its price; nothing starts and nothing changes', async () => {
    const { ws, url } = await fresh()
    for (let i = 0; i < 12; i++) await s.send(url, { title: i % 4 === 3 ? `Customers cannot use the checkout ${i}` : i % 4 === 2 ? `Customers say hello ${i}` : `Disk ${i}` })
    const [before, seen] = [await counts(ws), await s.messages(ws, 't1')]
    const said = await tried(ws, SENTENCE)
    expect(said).toMatchObject({ from: 'messages', model: 'deepseek-v4-flash' })
    expect(said.results.map((r) => [r.number, r.answer])).toEqual([[12, 'yes'], [11, 'unsure'], [10, 'no'], [9, 'no'], [8, 'yes'], [7, 'unsure'], [6, 'no'], [5, 'no'], [4, 'yes'], [3, 'unsure']])
    expect(said.usdEach! * 100).toBeLessThan(0.05)
    expect(await counts(ws)).toEqual(before)
    expect(await s.messages(ws, 't1')).toEqual(seen)
  })

  test('nothing came in yet: nothing to try, or the made-up events of its triggers', async () => {
    const { ws } = await fresh()
    expect(await tried(ws, SENTENCE)).toEqual({ from: 'examples', results: [], left: 0, usdEach: null, model: 'deepseek-v4-flash' })
  })

  test('answers of another shape and a model that is away stand in the result', async () => {
    const { ws, url } = await fresh()
    await s.send(url, { title: 'checker answers prose' })
    await s.send(url, { title: 'checker answers 500' })
    expect((await tried(ws, SENTENCE)).results.map((r) => [r.answer, r.problem])).toEqual([['failed', 'model_away'], ['failed', 'other_answer']])
  })

  test('a script in the workspace, which is woken up for it, five at a time and with what it worked out', async () => {
    const { ws, url } = await fresh()
    for (let i = 1; i <= 7; i++) await s.send(url, { title: `n ${i}`, severity: i })
    const { look } = s.spaces
    s.spaces.look = (run) => (run.number > 2 ? { answer: 'yes', reason: 'high', result: { severity: String((JSON.parse(run.event) as { severity: number }).severity) } } : { answer: 'failed', problem: 'too_slow' })
    const before = s.spaces.runner.calls.length
    try {
      const said = await tried(ws, { ...SCRIPT, network: true })
      expect(said).toMatchObject({ from: 'messages', left: 0, model: null, usdEach: null })
      expect(said.results.map((r) => [r.number, r.answer, r.problem, r.result.map((f) => f.value)])).toEqual([[7, 'yes', null, ['7']], [6, 'yes', null, ['6']], [5, 'yes', null, ['5']], [4, 'yes', null, ['4']], [3, 'yes', null, ['3']], [2, 'failed', 'too_slow', []], [1, 'failed', 'too_slow', []]])
      const calls = s.spaces.runner.calls.slice(before).filter((c) => c.channel === 'automations:checkStarts')
      expect(calls.map((c) => [(c.args[1] as unknown[]).length, c.actingFor])).toEqual([[5, { userId: s.P.owner.userId }], [2, { userId: s.P.owner.userId }]])
      expect((calls[0]!.args[1] as Array<{ network: boolean }>).every((r) => r.network)).toBe(true)
      expect(s.spaces.runs.get(ws)).toBeUndefined()
    } finally {
      s.spaces.look = look
    }
  })

  test('a script that takes long is not tried with the rest: nobody waits a minute', async () => {
    const { ws, url } = await fresh()
    for (let i = 1; i <= 7; i++) await s.send(url, { title: `n ${i}` })
    const { look } = s.spaces
    const now = s.w.clock.now
    try {
      for (const [ms, tried_, left] of [[4_000, 5, 2], [3_990, 7, 0]] as const) {
        s.spaces.look = () => { s.w.clock.now += ms; return { answer: 'failed', problem: 'too_slow' } }
        const said = await tried(ws, SCRIPT)
        expect([said.results.map((r) => r.number), said.left]).toEqual([[7, 6, 5, 4, 3, 2, 1].slice(0, tried_), left])
      }
    } finally {
      s.spaces.look = look
      s.w.clock.now = now
    }
  })

  test('a workspace that cannot run, is older or does not answer is said in words', async () => {
    const { ws, url } = await fresh()
    await s.send(url, { title: 'x' })
    const { before } = s.spaces
    const cases: Array<[() => never, unknown[]]> = [
      [() => { throw new RunnerCallError('refused', 'made up', 'CHANNEL_NOT_FOUND') }, [409, 'conflict', 'workspace_outdated']],
      [() => { throw new RunnerCallError('timeout', 'made up') }, [503, 'unavailable', 'runner_timeout']],
      [() => { throw new RunnerCallError('workspace_unavailable', 'made up', 'quota_exceeded') }, [409, 'conflict', 'workspace_not_running']],
    ]
    try {
      for (const [fail, expected] of cases) {
        s.spaces.before = fail
        expect(problemOf(await ask(s.P.owner, 'POST', ws, '/check/try', { check: SCRIPT }))).toEqual(expected)
      }
    } finally {
      s.spaces.before = before
    }
  })
})
