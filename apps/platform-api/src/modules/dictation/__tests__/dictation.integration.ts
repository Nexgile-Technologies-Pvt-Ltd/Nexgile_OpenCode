/**
 * Dictation of an organisation (EVR-3, docs/cloud/dictation.md) over HTTP and against PostgreSQL, with a speech service of this test: who chooses
 * the place, who may have speech turned into text, what a workspace is told, what it costs, and that nothing of what is said is kept.
 * Run by `bun run test:platform dictation` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DICTATION_ROUTES, DictationAnswer, OrgDictation } from '@nexgile/platform-client'
import { shareAiConnection } from '../../../../test/helpers/ai-connection.ts'
import { orgsWorld, twoOrgs, type OrgsWorld, type Person, type TwoOrgContext, type WorldApp } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { BUDGETS_FLAG } from '../../usage/budgets.ts'
import { AiSettingsService } from '../../ai-settings/service.ts'

setDefaultTimeout(60_000)

const FLAG = 'cloud.dictation_languages'
/** Three seconds of silence: 16-bit WAV with 16,000 values a second. */
function wav(seconds: number): string {
  const data = seconds * 32_000
  const bytes = Buffer.alloc(44 + data)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(36 + data, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(16_000, 24)
  bytes.writeUInt32LE(32_000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(data, 40)
  return bytes.toString('base64')
}
const AUDIO = wav(3)
const SAID = 'Die geheime Zahl ist siebzehn'

let w: OrgsWorld
let on: WorldApp
let off: WorldApp
let c: TwoOrgContext
let service: ReturnType<typeof Bun.serve>
let heard: { key: string | null; language: string | null; bytes: number }[] = []
let answers: () => Response = () => Response.json({ text: SAID, language: 'german' })

const flagsWith = (rules: Record<string, object>) => new FlagService({ env: 'test', source: staticFlagSource(new Map(Object.entries(rules))), logger: w.deps.logger, refreshMs: 3_600_000 })

beforeAll(async () => {
  w = await orgsWorld()
  service = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      const form = await req.formData()
      heard.push({ key: req.headers.get('authorization'), language: form.get('language') as string | null, bytes: (form.get('file') as File).size })
      return answers()
    },
  })
  const everybody = { enabled: true, percent: 100 }
  const [flags, none] = [flagsWith({ [FLAG]: everybody, [BUDGETS_FLAG]: everybody }), flagsWith({})]
  await Promise.all([flags.refresh(), none.refresh()])
  const config = { directModelFakeUrl: `http://127.0.0.1:${service.port}/v1` }
  on = w.app({ config, deps: { flags } })
  off = w.app({ config, deps: { flags: none } })
  c = await twoOrgs(w, 'dictation')
}, 120_000)
afterAll(async () => {
  service?.stop(true)
  await w?.close()
})
beforeEach(() => {
  heard = []
  answers = () => Response.json({ text: SAID, language: 'german' })
})

const path = (org: string) => `/api/v1/orgs/${org}/ai-dictation`
const read = async (who: Person, org = c.orgA.id) => OrgDictation.parse((await on.call(who, 'GET', path(org))).body)
const choose = async (who: Person, place: object, org = c.orgA.id) => on.call(who, 'PUT', path(org), { expectedVersion: (await read(who, org)).version, place })
const speak = (who: Person, body: object = {}, org = c.orgA.id, at = on) => at.call(who, 'POST', `/api/v1/orgs/${org}/dictation`, { audio: AUDIO, language: 'de', ...body })

describe('where speech is turned into text', () => {
  test('without a connection there is only the browser; with one that can listen it is offered', async () => {
    const { owner, editor, viewer } = c.members.A
    expect(await read(editor)).toMatchObject({ place: { kind: 'any' }, connections: [], isGone: false, maySend: true, mayChange: false, version: 0, updatedAt: null })
    expect(DictationAnswer.parse((await speak(editor)).body)).toEqual({ ok: false, code: 'no_engine', end: null })

    const shared = await shareAiConnection(on, owner, c.orgA.id, { slug: 'speech', name: 'Acme speech' })
    // A connection that cannot listen is not named
    await on.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/ai-connections`, { slug: 'claude', name: 'Claude', presetId: 'anthropic', providerType: 'anthropic', apiKey: 'sk-ant-made-up-0001', workspaceScope: 'all' })
    expect(await read(viewer)).toMatchObject({ connections: [{ connection: shared.slug, name: 'Acme speech', model: 'DeepSeek ASR', isEverywhere: true }], maySend: false, mayChange: false })
    expect(await read(owner)).toMatchObject({ mayChange: true })
  })

  test('an Owner or Admin chooses it, and nobody else; the version keeps two of them apart; the audit log says it', async () => {
    const { owner, admin, editor, viewer } = c.members.A
    for (const who of [editor, viewer]) expect((await choose(who, { kind: 'browser' })).status).toBe(403)
    expect((await choose(admin, { kind: 'connection', connection: 'speech' })).body).toMatchObject({ place: { kind: 'connection', connection: 'speech' }, version: 1 })
    expect((await on.call(owner, 'PUT', path(c.orgA.id), { expectedVersion: 0, place: { kind: 'browser' } })).status).toBe(409)
    for (const connection of ['claude', 'missing']) {
      const refused = await choose(owner, { kind: 'connection', connection })
      expect([refused.status, JSON.stringify(refused.body).includes('body.place.connection')]).toEqual([400, true])
    }
    expect((await choose(owner, { kind: 'browser' })).body).toMatchObject({ place: { kind: 'browser' }, version: 2 })
    // The same once more changes nothing
    expect((await choose(owner, { kind: 'browser' })).body).toMatchObject({ version: 2 })
    expect((await choose(owner, { kind: 'any' })).body).toMatchObject({ place: { kind: 'any' }, version: 3 })
    const rows = (await w.t.admin`select details from audit_events where org_id = ${c.orgA.id} and action = 'ai_dictation.updated' order by occurred_at, seq`) as { details: object }[]
    expect(rows.map((row) => row.details)).toEqual([{ place: 'connection', connection: 'speech' }, { place: 'browser' }, { place: 'any' }])
  })

  test('a workspace is told, with the slug that it knows, and hears of each change', async () => {
    const { owner } = c.members.A
    const settings = new AiSettingsService({ keys: w.deps.keys, audit: w.deps.auditSink, now: w.deps.now, env: 'test' })
    const told = () => w.t.db.withOrg(c.orgA.id, async (tx) => (await settings.forRunner(tx, Bun.randomUUIDv7())).answer)
    const before = await told()
    expect(before.policy.dictation).toBeUndefined()
    await choose(owner, { kind: 'connection', connection: 'speech' })
    const after = await told()
    expect([after.policy.dictation, after.version > before.version]).toEqual([{ kind: 'connection', connection: 'org-speech' }, true])
    await choose(owner, { kind: 'browser' })
    expect((await told()).policy.dictation).toEqual({ kind: 'browser' })
    await choose(owner, { kind: 'any' })
  })
})

describe('a piece of speech without a workspace', () => {
  test('is turned into text at the connection, in the language of the person', async () => {
    const { editor } = c.members.A
    expect(DictationAnswer.parse((await speak(editor)).body)).toEqual({ ok: true, text: SAID, language: 'de', connection: 'speech' })
    expect((await speak(editor, { language: 'auto' })).body).toMatchObject({ ok: true })
    expect(heard.map(({ language, bytes }) => [language, bytes])).toEqual([['de', 96_044], [null, 96_044]])
    expect(heard[0]!.key).toStartWith('Bearer ')
  })

  test('costs the organisation money, for who speaks, once for each piece', async () => {
    const { editor } = c.members.A
    await w.t.admin`delete from spend_entries`
    await speak(editor)
    const rows = (await w.t.admin`select user_id, work, microusd, priced from spend_entries where org_id = ${c.orgA.id}`) as { user_id: string; work: string; microusd: unknown; priced: boolean }[]
    const [row] = rows
    expect(rows).toHaveLength(1)
    expect([row!.user_id, row!.work, row!.priced]).toEqual([editor.userId, 'transcription', true])
    // Three seconds at US$0.116 for an hour (`voice-cost.ts`)
    expect(Math.abs(Number(row!.microusd) - (3 / 3600) * 0.116 * 1e6)).toBeLessThanOrEqual(1)
  })

  test('nothing that was said is in the database or in a log', async () => {
    const { editor } = c.members.A
    await speak(editor)
    const tables = (await w.t.admin`select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' and table_name ~ '^(audit|usage|spend|jobs|org_ai)'`) as { table_name: string }[]
    expect(tables.length).toBeGreaterThan(5)
    for (const { table_name: table } of tables) {
      const [row] = (await w.t.admin.unsafe(`select count(*)::int as n from "${table}" t where t::text like '%siebzehn%'`)) as { n: number }[]
      expect([table, row!.n]).toEqual([table, 0])
    }
  })

  test('is refused where the organisation lets no speech go, and nothing leaves', async () => {
    const { owner, editor } = c.members.A
    await choose(owner, { kind: 'browser' })
    expect((await speak(editor)).body).toEqual({ ok: false, code: 'not_allowed', end: null })
    await shareAiConnection(on, owner, c.orgA.id, { slug: 'second', name: 'Second', asDefault: false })
    await choose(owner, { kind: 'connection', connection: 'second' })
    expect((await speak(editor, { connection: 'speech' })).body).toEqual({ ok: false, code: 'not_allowed', end: null })
    expect(heard).toEqual([])
    expect((await speak(editor)).body).toMatchObject({ ok: true, connection: 'second' })

    // The chosen one is gone: the browser, and not quietly another provider
    const list = (await on.call(owner, 'GET', `/api/v1/orgs/${c.orgA.id}/ai-connections`)).body.items as { id: string; slug: string }[]
    await on.call(owner, 'DELETE', `/api/v1/orgs/${c.orgA.id}/ai-connections/${list.find((one) => one.slug === 'second')!.id}`)
    expect(await read(editor)).toMatchObject({ place: { kind: 'connection', connection: 'second' }, isGone: true })
    expect((await speak(editor)).body).toEqual({ ok: false, code: 'no_engine', end: null })
    expect(heard).toHaveLength(1)
    await choose(owner, { kind: 'any' })
  })

  test('says why it failed, without a word of the provider', async () => {
    const { editor } = c.members.A
    for (const [status, code] of [[401, 'not_authenticated'], [500, 'request_failed'], [404, 'endpoint_missing']] as const) {
      answers = () => Response.json({ error: { message: 'the key sk-secret is wrong' } }, { status })
      const answer = await speak(editor)
      expect([answer.status, answer.body]).toEqual([200, { ok: false, code, end: null }])
    }
  })

  test('a budget at its end says so, and nothing leaves', async () => {
    const { owner, editor } = c.members.A
    const made = await on.call(owner, 'POST', `/api/v1/orgs/${c.orgA.id}/budgets`, { scope: 'each_person', work: 'transcription', period: 'day', amountUsd: 0 })
    expect(made.status).toBe(200)
    expect((await speak(editor)).body).toMatchObject({ ok: false, code: 'budget', end: { limitKey: 'budget', scope: 'person', work: 'transcription' } })
    expect(heard).toEqual([])
    await on.call(owner, 'DELETE', `/api/v1/orgs/${c.orgA.id}/budgets/${made.body.budget.id}?expectedVersion=1`)
  })
})

describe('rights', () => {
  test('who may only read sends nothing; another organisation is not found; a wrong body is refused', async () => {
    const { viewer, editor } = c.members.A
    expect((await speak(viewer)).status).toBe(403)
    expect([(await speak(editor, {}, c.orgB.id)).status, (await on.call(editor, 'GET', path(c.orgB.id))).status, (await on.call(editor, 'GET', `/api/v1/orgs/${c.orgB.id}/dictation/models/small?device=cpu`)).status]).toEqual([404, 404, 404])
    for (const body of [{ audio: '' }, { audio: '<not base64>'.repeat(10) }, { language: 'klingon' }, { connection: 'No Slug' }, { more: 1 }]) expect([body, (await speak(editor, body)).status]).toEqual([body, 400])
    expect((await speak(editor, { audio: wav(70) })).status).toBe(413)
    for (const query of ['', '?device=toaster']) expect((await on.call(editor, 'GET', `/api/v1/orgs/${c.orgA.id}/dictation/models/small${query}`)).status).toBe(400)
    expect((await on.call(editor, 'GET', `/api/v1/orgs/${c.orgA.id}/dictation/models/huge?device=cpu`)).status).toBe(400)
    expect(heard).toEqual([])
  })

  test('with the switch off no route answers', async () => {
    const { owner } = c.members.A
    const org = c.orgA.id
    const asked = [
      off.call(owner, 'GET', path(org)),
      off.call(owner, 'PUT', path(org), { expectedVersion: 0, place: { kind: 'any' } }),
      speak(owner, {}, org, off),
      off.call(owner, 'GET', `/api/v1/orgs/${org}/dictation/models/small?device=cpu`),
      off.call(owner, 'GET', `/api/v1/orgs/${org}/dictation/models/small/file?device=cpu&part=0&sha256=${'0'.repeat(64)}`),
    ]
    expect(asked).toHaveLength(Object.keys(DICTATION_ROUTES).length)
    for (const { status, body } of await Promise.all(asked)) expect([status, body.error.code]).toEqual([403, 'feature_disabled'])
  })
})
