/**
 * GRD-3 on PostgreSQL: the papers for an assessor. Who may read and change them, how it stands with a control, the files that show a point, and the archive
 * with everything. Run by `bun run test:platform studio/content-rules/__tests__/papers`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findLawSet, type LawSetId, pointsOfSet, switchedOn, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import {
  RULE_CONTROL_STATES, STUDIO_RULE_PAPERS_LIMITS as L, STUDIO_RULE_PAPERS_ROUTES, StudioControlState, StudioRulePaper, StudioRulePapers, StudioRulePapersConflict,
} from '@nexgile/platform-client'
import { strFromU8, unzipSync } from 'fflate'
import { authHeaders } from '../../../../test/helpers/sign-in.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { FlagService, staticFlagSource } from '../../../flags/flags.ts'
import { rotateOrg } from '../../../modules/keys/rotation.ts'
import { createCapturingLogger } from '../../../observability/logger.ts'
import { closePackageReading } from '../../reading/index.ts'
import { rulesWorld, type RulesWorld } from './rules-world.ts'

setDefaultTimeout(120_000)
const BASE = 'http://localhost:8080'

let s: RulesWorld
let A: RulesWorld['A']
let folder: string
const org = () => s.r.m.c.orgA.id
const sql = () => s.r.m.w.t.admin
const path = (rest = '', { orgId = org(), set = 'irap' } = {}) => `/api/v1/orgs/${orgId}/studio/content-rules/papers/${set}${rest}`
const ask = (who: Person | null, method: string, rest = '', body?: unknown, orgId = org()) => s.r.m.w.call(who, method, path(rest, { orgId }), body)
const on = (...ids: LawSetId[]): WrittenRules => ids.reduce((all, id) => switchedOn(all, findLawSet(id)), {} as WrittenRules)
/** Another control that a platform for agents touches. */
const OTHER = findLawSet('ism').points!.all.find((one) => one !== 'ISM-0393')!
const digestOf = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex')

beforeAll(async () => {
  s = await rulesWorld('papers')
  A = s.A
  await s.r.haveKey()
  folder = await mkdtemp(join(tmpdir(), 'papers-'))
})
beforeEach(async () => {
  await s.empty()
  await sql()`delete from studio_control_states`
  await sql()`delete from studio_paper_files`
})
afterAll(async () => {
  closePackageReading()
  await rm(folder, { recursive: true, force: true })
  await s?.r.m.w.close()
})

const page = async (who = A.owner): Promise<StudioRulePapers> => {
  const answer = await ask(who, 'GET')
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioRulePapers.parse(answer.body)
}
const refusal = ({ status, body }: { status: number; body: any }) => [status, body?.error?.code, body?.error?.details?.limit ?? body?.error?.details?.[0]?.path ?? null]
const GOOD = { state: 'effective', evidence: 'good', reason: 'We have looked at it on the machine.', seen: null as number | null }
async function said(point: string, over: object = {}, who = A.admin): Promise<StudioControlState> {
  const answer = await ask(who, 'PUT', `/states/${point}`, { ...GOOD, ...over })
  expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  return StudioControlState.parse(answer.body)
}
async function handIn(name: string, bytes: Uint8Array | string, { who = A.admin as Person | null, point = 'irap:Papers.1', orgId = org(), set = 'irap' } = {}) {
  s.r.m.w.clock.now += 1_000
  const answer = await s.r.m.w.fetch(`${BASE}${path(`/files?name=${encodeURIComponent(name)}&point=${encodeURIComponent(point)}`, { orgId, set })}`, {
    method: 'POST', headers: { ...(who && authHeaders(who, new URL(BASE).origin)), 'content-type': 'application/octet-stream' }, body: Buffer.from(bytes as Uint8Array),
  })
  const text = await answer.text()
  return { status: answer.status, text, body: (text === '' ? null : JSON.parse(text)) as any }
}
async function added(name: string, bytes: Uint8Array | string, point?: string): Promise<StudioRulePaper> {
  const { status, text, body } = await handIn(name, bytes, { ...(point && { point }) })
  expect([status, status === 201 ? '' : text]).toEqual([201, ''])
  return StudioRulePaper.parse(body)
}
const load = (rest: string, who: Person | null = A.owner) => s.r.m.w.fetch(`${BASE}${path(rest)}`, { headers: { ...(who && { cookie: who.cookie }) } })
async function archive(query = '', who = A.owner): Promise<{ name: string; bytes: Uint8Array; files: Record<string, Uint8Array> }> {
  const answer = await load(`/archive${query}`, who)
  expect([answer.status, answer.headers.get('content-type'), answer.headers.get('cache-control')]).toEqual([200, 'application/zip', 'private, no-store'])
  const bytes = new Uint8Array(await answer.arrayBuffer())
  return { name: answer.headers.get('content-disposition')!, bytes, files: unzipSync(bytes) }
}
const audit = async () => ((await sql()`select action, actor_id as actor, details from audit_events where org_id = ${org()} and action like 'studio.rules.%' order by occurred_at, id`) as Array<{ action: string; actor: string; details: any }>)
const since = async <T>(work: () => Promise<T>) => {
  const before = (await audit()).length
  await work()
  return (await audit()).slice(before)
}

describe('who may do what', () => {
  test('Owners, Admins and auditors read it and save the archive, Owners and Admins change it, and another organisation gets no hint', async () => {
    const file = await added('A plan.txt', 'our plan')
    const WAYS: Record<keyof typeof STUDIO_RULE_PAPERS_ROUTES, { change: boolean; go(who: Person | null, orgId?: string): Promise<number> }> = {
      'studio.rulePapers.page': { change: false, go: async (who, orgId) => (await ask(who, 'GET', '', undefined, orgId)).status },
      'studio.rulePapers.file': { change: false, go: async (who, orgId) => (await s.r.m.w.fetch(`${BASE}${path(`/files/${file.id}`, { orgId: orgId ?? org() })}`, { headers: { ...(who && { cookie: who.cookie }) } })).status },
      'studio.rulePapers.archive': { change: false, go: async (who, orgId) => (await s.r.m.w.fetch(`${BASE}${path('/archive', { orgId: orgId ?? org() })}`, { headers: { ...(who && { cookie: who.cookie }) } })).status },
      'studio.rulePapers.setState': { change: true, go: async (who, orgId) => (await ask(who, 'PUT', '/states/ISM-0393', { ...GOOD, seen: (await page()).states[0]?.revision ?? null }, orgId)).status },
      'studio.rulePapers.addFile': { change: true, go: async (who, orgId) => (await handIn('More.txt', 'x', { who, ...(orgId && { orgId }) })).status },
      'studio.rulePapers.setPoints': { change: true, go: async (who, orgId) => (await ask(who, 'PUT', `/files/${file.id}`, { points: ['irap:Papers.1'], seen: (await page()).files.find(({ id }) => id === file.id)!.revision }, orgId)).status },
      'studio.rulePapers.delete': { change: true, go: async (who, orgId) => (await ask(who, 'DELETE', `/files/${(await added('Goes.txt', 'x')).id}`, undefined, orgId)).status },
    }
    const ok = (id: string) => (id === 'studio.rulePapers.addFile' ? 201 : 200)
    expect(Object.keys(WAYS).sort()).toEqual(Object.keys(STUDIO_RULE_PAPERS_ROUTES).sort())
    for (const [id, { change, go }] of Object.entries(WAYS)) {
      s.r.m.w.clock.now += 61_000
      for (const who of [A.owner, A.admin]) expect([id, await go(who)]).toEqual([id, ok(id)])
      for (const who of [A.editor, A.viewer]) expect([id, await go(who)]).toEqual([id, 403])
      for (const who of Object.values(s.r.m.c.members.B)) expect([id, await go(who)]).toEqual([id, 404])
      // in their own organisation nothing of ours is there
      const own = await go(s.r.m.c.members.B.owner, s.r.m.c.orgB.id)
      expect([id, own]).toEqual([id, id === 'studio.rulePapers.file' || id === 'studio.rulePapers.setPoints' || id === 'studio.rulePapers.delete' ? 404 : own])
      expect([id, await go(null)]).toEqual([id, 401])
      await sql()`update memberships set auditor = true where user_id = ${A.viewer.userId} and org_id = ${org()}`
      try {
        s.r.m.w.clock.now += 61_000
        expect([id, await go(A.viewer)]).toEqual([id, change ? 403 : 200])
        if (!change) expect((await page(A.viewer)).mayChange).toBe(false)
      } finally {
        await sql()`update memberships set auditor = false where user_id = ${A.viewer.userId}`
      }
    }
    expect((await page(A.admin)).mayChange).toBe(true)
  })

  test('behind its switch: while it is off, none of the routes is there', async () => {
    const file = await added('A plan.txt', 'our plan')
    const source = staticFlagSource()
    source.rows.set('studio.enabled', { enabled: true, percent: 100 })
    const flags = new FlagService({ env: 'test', source, logger: createCapturingLogger({ env: 'test', version: 'test' }).logger })
    await flags.start()
    const app = s.r.m.w.app({ deps: { flags } })
    const CALLS: Array<[string, string, unknown?]> = [['GET', ''], ['PUT', '/states/ISM-0393', GOOD], ['POST', '/files?name=a.txt&point=irap:Papers.1'], ['GET', `/files/${file.id}`], ['PUT', `/files/${file.id}`, { points: ['irap:Papers.2'], seen: 1 }], ['DELETE', `/files/${file.id}`], ['GET', '/archive']]
    expect(CALLS).toHaveLength(Object.keys(STUDIO_RULE_PAPERS_ROUTES).length)
    for (const [method, rest, body] of CALLS) {
      const answer = await app.call(A.owner, method, path(rest), body)
      expect([method, rest, answer.status, answer.body.error?.code]).toEqual([method, rest, 403, 'feature_disabled'])
    }
    expect((await page()).files).toMatchObject([{ id: file.id, points: ['irap:Papers.1'] }])
  })
})

describe('how it stands with a control', () => {
  test('each state can be said, with who said it, when and by which edition, and the reason stands encrypted in the database', async () => {
    const controls = findLawSet('ism').points!.all
    for (const [at, state] of RULE_CONTROL_STATES.entries()) {
      const evidence = ['effective', 'ineffective', 'alternate'].includes(state) ? 'fair' : null
      const reason = state === 'not_assessed' ? '' : `  A secret reason ${at}\nin two lines  `
      const one = await said(controls[at]!, { state, evidence, reason })
      expect(one).toEqual({
        point: controls[at]!, state, evidence, reason: reason.trim(), edition: findLawSet('ism').points!.edition, revision: 1,
        changedBy: { id: A.admin.userId, name: expect.any(String) }, changedAt: new Date(s.r.m.w.clock.now).toISOString(),
      })
    }
    expect((await page()).states.map(({ point, state }) => [point, state]).sort()).toEqual(RULE_CONTROL_STATES.map((state, at) => [controls[at]!, state]).sort())
    const rows = JSON.stringify(await sql()`select *, encode(reason_encrypted, 'escape') as readable from studio_control_states`)
    expect([rows.includes('secret reason'), rows.includes('not_implemented')]).toEqual([false, true])
    expect(JSON.stringify(await audit())).not.toContain('secret reason')
  })

  test('what is wrong is refused, and nothing is written: no reason, a proof beside a control that nobody looked at, a control that is not there', async () => {
    const before = (await audit()).length
    const put = async (over: object, point = 'ISM-0393') => refusal(await ask(A.admin, 'PUT', `/states/${point}`, { ...GOOD, ...over }))
    for (const state of RULE_CONTROL_STATES.filter((one) => one !== 'not_assessed')) expect([state, await put({ state, evidence: null, reason: ' \n ' })]).toEqual([state, [400, 'validation_failed', 'body.reason']])
    for (const state of ['not_assessed', 'not_applicable', 'no_visibility', 'not_implemented']) expect([state, await put({ state })]).toEqual([state, [400, 'validation_failed', 'body.evidence']])
    expect(await put({ state: 'implemented' })).toEqual([400, 'validation_failed', 'body.state'])
    expect(await put({ evidence: 'perfect' })).toEqual([400, 'validation_failed', 'body.evidence'])
    expect(await put({ reason: 'x'.repeat(L.reason + 1) })).toEqual([400, 'validation_failed', 'body.reason'])
    expect(await put({ reason: 'It is \u202Eeurces' })).toEqual([400, 'validation_failed', 'body.reason'])
    expect(await put({ seen: 0 })).toEqual([400, 'validation_failed', 'body.seen'])
    expect(await put({ more: true })).toEqual([400, 'validation_failed', expect.anything()])
    expect(await put({}, 'ISM-99999')).toEqual([404, 'not_found', null])
    expect((await put({}, 'ISM 0393;drop'))[0]).toBe(400)
    // the points of the assessment itself have no state: the content rules say how it stands with them
    expect(await put({}, 'Papers.1')).toEqual([404, 'not_found', null])
    expect((await s.r.m.w.call(A.admin, 'GET', path('', { set: 'soc2' }))).status).toBe(400)
    expect((await s.r.m.w.call(A.admin, 'GET', path('', { set: 'ism' }))).status).toBe(400)
    expect([(await page()).states, (await audit()).length]).toEqual([[], before])
    // the longest reason, with letters of four bytes
    expect((await said('ISM-0393', { reason: '𝔸'.repeat(L.reason / 2) })).reason).toBe('𝔸'.repeat(L.reason / 2))
  })

  test('the second of two people who looked at the same sees what the first one wrote, and overwrites nothing', async () => {
    const first = await said('ISM-0393', { reason: 'The first one.' })
    const late = await ask(A.bea, 'PUT', '/states/ISM-0393', { ...GOOD, state: 'ineffective', reason: 'The second one.' })
    expect([late.status, late.body.error.code]).toEqual([409, 'conflict'])
    expect(StudioRulePapersConflict.parse(late.body.error.details)).toEqual({ reason: 'changed', state: first })
    const next = await said('ISM-0393', { state: 'ineffective', reason: 'The second one.', seen: 1 }, A.bea)
    expect([next.revision, next.changedBy?.id]).toEqual([2, A.bea.userId])
    // an old page
    expect((await ask(A.admin, 'PUT', '/states/ISM-0393', { ...GOOD, seen: 1 })).status).toBe(409)
    // a page that says it saw something where nothing is
    const none = await ask(A.admin, 'PUT', `/states/${OTHER}`, { ...GOOD, seen: 3 })
    expect([none.status, none.body.error.details]).toEqual([409, { reason: 'changed', state: null }])
    expect((await page()).states).toEqual([next])
  })

  test('of ten answers at one moment one holds, for the first word and for each later one', async () => {
    for (const seen of [null, 1]) {
      const all = await Promise.all(Array.from({ length: 10 }, (_, at) => ask(at % 2 ? A.admin : A.bea, 'PUT', '/states/ISM-0393', { ...GOOD, reason: `Word ${seen} ${at}`, seen })))
      expect(all.map(({ status }) => status).sort()).toEqual([200, ...Array(9).fill(409)])
      const [{ reason }] = (await page()).states as [StudioControlState]
      expect(reason).toBe(all.find(({ status }) => status === 200)!.body.reason)
    }
  })

  test('the same once more writes nothing. With a new edition it does: somebody has looked again', async () => {
    const rows = await since(() => said('ISM-0393'))
    expect(rows).toMatchObject([{ action: 'studio.rules.state_given', actor: A.admin.userId, details: { set: 'ism', point: 'ISM-0393', state: 'effective', evidence: 'good', before: null } }])
    expect(await since(async () => expect((await said('ISM-0393', { seen: 1 })).revision).toBe(1))).toEqual([])
    // and with the number from before, because the answer to the first one never came
    expect(await since(async () => expect((await said('ISM-0393', { seen: null })).revision).toBe(1))).toEqual([])
    await sql()`update studio_control_states set edition = 'March 2020'`
    expect((await page()).states[0]!.edition).toBe('March 2020')
    expect(await since(async () => expect(await said('ISM-0393', { seen: 1 })).toMatchObject({ revision: 2, edition: findLawSet('ism').points!.edition }))).toMatchObject([{ details: { before: 'effective' } }])
  })

  test('a control that the newest edition does not have any more keeps its state, and somebody may still say something about it', async () => {
    await said('ISM-0393')
    await sql()`update studio_control_states set point = 'ISM-0001', reason_encrypted = null`
    expect((await page()).states[0]).toMatchObject({ point: 'ISM-0001', reason: '' })
    expect((await said('ISM-0001', { state: 'not_applicable', evidence: null, reason: 'It is gone.', seen: 1 })).reason).toBe('It is gone.')
    expect(strFromU8((await archive()).files['controls.csv']!)).toContain('ISM-0001')
  })

  test('after the organisation has got a new key, the reasons open as before', async () => {
    await said('ISM-0393')
    await said(OTHER, { reason: 'Another reason.' })
    await said('ISM-1203', { state: 'not_assessed', evidence: null, reason: '' })
    const { db, keys } = s.r.m.w.deps
    expect((await rotateOrg(db, keys.keyring, org(), { batchSize: 1 })).failures).toEqual([])
    const versions = (await sql()`select distinct encode(substring(reason_encrypted from 2 for 4), 'hex') as version from studio_control_states where org_id = ${org()} and reason_encrypted is not null`) as Array<{ version: string }>
    expect(versions.map(({ version }) => Number.parseInt(version, 16))).toEqual([2])
    expect((await page()).states.map(({ reason }) => reason).sort()).toEqual(['', 'Another reason.', GOOD.reason])
  })

  test('when an account goes, the word stays without a name', async () => {
    await said('ISM-0393')
    await sql()`update studio_control_states set changed_by = null`
    expect((await page()).states[0]).toMatchObject({ changedBy: null, reason: GOOD.reason })
  })
})

describe('the files', () => {
  test('a file comes back as it was, only ever to be saved, with its name in every script', async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(65_536))
    const names = ['Sicherheitsplan Übersicht.pdf', 'خطة.pdf', '計画 🛡️.png', '<b>plan.html', "it's; \"a\" plan.txt"]
    for (const name of names) {
      const file = await added(name, bytes, 'ism:ISM-0393')
      expect(file).toMatchObject({ bytes: 65_536, digest: digestOf(bytes), points: ['ism:ISM-0393'], revision: 1, addedBy: { id: A.admin.userId } })
      const rows = await since(async () => {
        const answer = await load(`/files/${file.id}`)
        expect([answer.status, answer.headers.get('content-type'), answer.headers.get('x-content-type-options'), answer.headers.get('cache-control')]).toEqual([200, 'application/octet-stream', 'nosniff', 'private, no-store'])
        expect(answer.headers.get('content-disposition')).toMatch(/^attachment; /)
        expect(answer.headers.get('content-disposition')).toContain(encodeURIComponent(file.name).replaceAll("'", '%27'))
        expect(new Uint8Array(await answer.arrayBuffer())).toEqual(bytes)
      })
      expect(rows).toMatchObject([{ action: 'studio.rules.papers_saved', actor: A.owner.userId, details: { set: 'irap', file: file.id, files: 1 } }])
    }
    const { files } = await page()
    expect(files.map(({ name }) => name)).toEqual(names.toReversed().map((name) => name.normalize('NFC')))
    expect(JSON.stringify(await audit())).not.toContain('Sicherheitsplan')
  })

  test('nothing comes in that is empty, too large, without a name or for a point that is not there', async () => {
    const wrong = async (name: string, bytes: Uint8Array | string, point?: string) => refusal(await handIn(name, bytes, { ...(point && { point }) }))
    expect(await wrong('empty.txt', '')).toEqual([400, 'validation_failed', 'body'])
    expect((await wrong('', 'x'))[0]).toBe(400)
    expect((await wrong('x'.repeat(L.name + 1), 'x'))[0]).toBe(400)
    expect((await wrong('plan\u202Efdp.exe', 'x'))[0]).toBe(400)
    for (const point of ['irap:Papers.99', 'ism:ISM-99999', 'soc2:CC1.1', 'pspf:PSPF.1', 'Papers.1', 'irap:', 'constructor:Papers.1']) expect([point, (await wrong('a.txt', 'x', point)).slice(0, 2)]).toEqual([point, [400, 'validation_failed']])
    expect((await wrong('large.bin', new Uint8Array(L.fileBytes + 1))).slice(0, 2)).toEqual([413, 'payload_too_large'])
    expect((await page()).files).toEqual([])
    expect(await sql()`select id from objects where class = 'studio_rule_paper' and org_id = ${org()} and state = 'ready' and owner_ref is not null and not exists (select 1 from studio_paper_files p where p.id = objects.id) and created_at > now() + interval '1 day'`).toHaveLength(0)
    // the largest one that may
    expect((await added('large.bin', new Uint8Array(L.fileBytes))).bytes).toBe(L.fileBytes)
  })

  test('there are so many of them and no more, and so many bytes together and no more', async () => {
    const first = await added('one.txt', 'x')
    const [object] = (await sql()`select * from objects where id = ${first.id}`) as [Record<string, unknown>]
    const more = async (count: number, bytes: number) => {
      const ids = Array.from({ length: count }, () => Bun.randomUUIDv7())
      const { id: _, key: __, size_bytes: ___, ...rest } = object
      for (let at = 0; at < count; at += 500) {
        const rows = ids.slice(at, at + 500)
        await sql()`insert into objects ${sql()(rows.map((id) => ({ ...rest, id, key: `${object.key}-${id}`, size_bytes: bytes })))}`
        await sql()`insert into studio_paper_files (org_id, id, law, points, revision, added_at) select org_id, id, 'irap', array['irap:Papers.1'], 1, now() from objects where id = any(${`{${rows.join()}}`}::uuid[])`
      }
      return ids
    }
    const ids = await more(L.files - 1, 1)
    expect(refusal(await handIn('over.txt', 'x'))).toEqual([422, 'limit_reached', 'studio_rule_papers'])
    const { files } = await page()
    expect(files).toHaveLength(L.files)
    const began = performance.now()
    await page()
    expect(performance.now() - began).toBeLessThan(1_000)
    // whoever deletes one has room for another
    expect((await ask(A.admin, 'DELETE', `/files/${ids[0]}`)).status).toBe(200)
    await added('fits.txt', 'x')

    await sql()`delete from objects where id = any(${`{${ids.join()}}`}::uuid[])`
    expect((await page()).files.map(({ name }) => name)).toEqual(['fits.txt', 'one.txt'])
    const [large] = await more(1, L.bytes - 3)
    expect((await added('last.txt', 'x')).bytes).toBe(1)
    expect(refusal(await handIn('over.txt', 'x'))).toEqual([422, 'limit_reached', 'studio_rule_paper_bytes'])
    expect((await page()).files.map(({ name }) => name)).not.toContain('over.txt')
    await sql()`delete from objects where id = ${large!}`
  })

  test('it shows one point or many, of the assessment and of the standard behind it, and two people do not take a point from each other', async () => {
    const file = await added('Security plan.pdf', 'plan')
    const set = (points: string[], seen: number, who = A.admin) => ask(who, 'PUT', `/files/${file.id}`, { points, seen })
    const points = ['irap:Papers.1', 'irap:Papers.2', 'ism:ISM-0393']
    const rows = await since(async () => expect(StudioRulePaper.parse((await set(points, 1)).body)).toMatchObject({ points, revision: 2 }))
    expect(rows).toMatchObject([{ action: 'studio.rules.paper_changed', details: { set: 'irap', file: file.id, points: 3, before: 1 } }])
    // the same once more, because the answer to the first one never came; not when one stands there twice
    expect(await since(async () => expect((await set([...points].reverse(), 1)).body).toMatchObject({ points, revision: 2 }))).toEqual([])
    expect((await set(['irap:Papers.1', 'irap:Papers.1', 'irap:Papers.2'], 2)).status).toBe(400)
    const late = await set(['irap:Papers.3'], 1, A.bea)
    expect([late.status, StudioRulePapersConflict.parse(late.body.error.details).file?.points]).toEqual([409, points])
    for (const wrong of [[], ['irap:Papers.1', 'irap:Papers.1'], ['irap:Papers.99'], ['soc2:CC1.1'], ['nothing']]) expect([wrong, (await set(wrong, 2)).status]).toEqual([wrong, 400])
    // the most that one may show: every point of both
    const all = [...findLawSet('irap').points!.all.map((one) => `irap:${one}`), ...findLawSet('ism').points!.all.map((one) => `ism:${one}`)]
    expect((await set(all, 2)).body.points).toHaveLength(all.length)
    // one that an older edition had may stay, and nobody can add it to another file
    await sql()`update studio_paper_files set points = array['irap:Papers.1', 'ism:ISM-0001']`
    expect((await set(['ism:ISM-0001', 'irap:Papers.2'], 3)).status).toBe(200)
    expect((await set(['irap:Papers.2'], 4)).status).toBe(200)
    expect((await set(['ism:ISM-0001', 'irap:Papers.2'], 5)).status).toBe(400)
    expect((await page()).files[0]!.points).toEqual(['irap:Papers.2'])
  })

  test('a deleted one is gone at once with its bytes, and the second person who presses hears that it is gone', async () => {
    const [stays, goes] = [await added('stays.txt', 'x'), await added('goes.txt', 'y')]
    const rows = await since(async () => expect((await ask(A.admin, 'DELETE', `/files/${goes.id}`)).status).toBe(200))
    expect(rows).toMatchObject([{ action: 'studio.rules.paper_deleted', details: { set: 'irap', file: goes.id, digest: goes.digest } }])
    expect((await ask(A.bea, 'DELETE', `/files/${goes.id}`)).status).toBe(404)
    expect((await load(`/files/${goes.id}`)).status).toBe(404)
    expect((await ask(A.admin, 'PUT', `/files/${goes.id}`, { points: ['irap:Papers.1'], seen: 1 })).status).toBe(404)
    expect((await page()).files).toEqual([stays])
    const [object] = (await sql()`select state from objects where id = ${goes.id}`) as Array<{ state: string }>
    expect(object?.state ?? 'gone').not.toBe('ready')
    expect(Object.keys((await archive()).files).filter((name) => name.startsWith('files/'))).toEqual(['files/0001 stays.txt'])
  })
})

describe('the archive', () => {
  /** Opened with the programs that every computer has, and each digest is checked by them too. */
  async function checkedByOthers(bytes: Uint8Array): Promise<string[]> {
    const at = await mkdtemp(join(folder, 'one-'))
    await Bun.write(join(at, 'papers.zip'), bytes)
    const run = async (...command: string[]) => {
      const program = Bun.spawn(command, { cwd: at, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, LC_ALL: 'C.UTF-8' } })
      const [out, wrong] = [await new Response(program.stdout).text(), await new Response(program.stderr).text()]
      expect([command[0], await program.exited, wrong]).toEqual([command[0], 0, ''])
      return out
    }
    await run('python3', '-I', '-c', 'import zipfile; z = zipfile.ZipFile("papers.zip"); assert z.testzip() is None; z.extractall("open")')
    const lines = (await run('bash', '-c', 'cd open && sha256sum -c SHA256SUMS')).trim().split('\n')
    expect(lines.filter((line) => !line.endsWith(': OK'))).toEqual([])
    return lines
  }

  test('it holds the overview, three tables, what the product shows, every file and the digests, and other programs open it', async () => {
    await s.signed(on('irap', 'ism') as never)
    await said('ISM-0393', { state: 'ineffective', evidence: 'poor', reason: 'It is =weak, "very"; weak\nand old.' })
    await said(OTHER, { state: 'not_applicable', evidence: null, reason: 'Nobody uses it.' })
    const files = [
      await added('plan.txt', 'the plan'), await added('plan.txt', 'another plan', 'ism:ISM-0393'), await added('../../etc/passwd', 'x'), await added('خطة 計画 🛡️ ü.pdf', 'y'),
      await added('=cmd|calc.csv', 'z'), await added('...', 'w'), await added(`${'long '.repeat(38)}.docx`, 'v'),
    ]
    const rows: any[] = await since(async () => {
      const { name, bytes, files: inside } = await archive('?timeZone=Australia/Canberra')
      expect(name).toContain(`irap-papers-${new Date(s.r.m.w.clock.now).toISOString().slice(0, 10)}.zip`)
      expect(Object.keys(inside).filter((one) => !one.startsWith('files/')).sort()).toEqual([
        'README.txt', 'SHA256SUMS', 'controls.csv', 'files.csv', 'overview.pdf', 'points.csv', 'product/irap.json', 'product/irap.pdf', 'product/ism.json', 'product/ism.pdf',
      ])
      const stored = Object.keys(inside).filter((one) => one.startsWith('files/'))
      expect(stored).toHaveLength(files.length)
      expect(stored.filter((one) => one.slice(6).includes('/') || one.includes('..') || one.includes('\\') || one.length > 130)).toEqual([])
      expect(stored.slice(0, 2)).toEqual(['files/0001 plan.txt', 'files/0002 plan.txt'])
      expect(stored.map((one) => digestOf(inside[one]!))).toEqual(files.map(({ digest }) => digest))
      expect(await checkedByOthers(bytes)).toHaveLength(Object.keys(inside).length - 1)

      const controls = strFromU8(inside['controls.csv']!)
      expect(controls).toContain('"It is =weak, ""very""; weak\nand old."')
      expect([controls.includes('Ineffective'), controls.includes('Not applicable'), controls.includes('files/0002 plan.txt')]).toEqual([true, true, true])
      for (const { id } of pointsOfSet(findLawSet('ism'))) expect(controls).toContain(id)
      const points = strFromU8(inside['points.csv']!)
      for (const { id } of pointsOfSet(findLawSet('irap'))) expect(points).toContain(id)
      const list = strFromU8(inside['files.csv']!)
      // no cell that a spreadsheet would run
      expect(list).not.toMatch(/(^|,|")=cmd/m)
      for (const { digest } of files) expect(list).toContain(digest)
      // the times are by the clock of whoever saves it, as a spreadsheet takes them for times, and each table says whose clock that is
      const clock = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Australia/Canberra', dateStyle: 'short', timeStyle: 'medium' })
      for (const { addedAt } of files) expect(list).toContain(clock.format(new Date(addedAt)))
      for (const table of [controls, points, list]) expect([table.includes('(Australia/Canberra)'), /\d{4}-\d\d-\d\dT\d/.test(table)]).toEqual([true, false])
      const readme = strFromU8(inside['README.txt']!)
      expect(readme).not.toMatch(/studio\.contentRules|\{\{|undefined|null/)
      expect(readme).toMatch(/\d{4}-\d\d-\d\d \d\d:\d\d:\d\d \(Australia\/Canberra\)/)
      expect(strFromU8(inside['overview.pdf']!.slice(0, 5))).toBe('%PDF-')
      expect(`${controls}${points}${list}`).not.toMatch(/studio\.contentRules|\{\{|undefined/)
    })
    expect(rows).toMatchObject([{ action: 'studio.rules.papers_saved', details: { set: 'irap', file: null, files: files.length, states: 2 } }])
  })

  test('with nothing in it yet it says that: no version, no report of the product, no file, and every control as not assessed', async () => {
    const { bytes, files } = await archive()
    expect(Object.keys(files).sort()).toEqual(['README.txt', 'SHA256SUMS', 'controls.csv', 'files.csv', 'overview.pdf', 'points.csv'])
    expect(await checkedByOthers(bytes)).toHaveLength(5)
    expect(strFromU8(files['controls.csv']!).match(/Not assessed/g)?.length).toBe(findLawSet('ism').points!.all.length)
    expect(strFromU8(files['files.csv']!).trim().split('\n')).toHaveLength(1)
  })

  test('for a spreadsheet of another language it comes with a semicolon', async () => {
    expect(strFromU8((await archive('?separator=semicolon')).files['points.csv']!).split('\n')[0]).toContain(';')
    expect((await load('/archive?timeZone=Nowhere/Here')).status).toBe(400)
  })

  test('stored bytes that are not those that came end it: nobody gets an archive that looks whole', async () => {
    const file = await added('plan.txt', 'the plan')
    await added('later.txt', 'more')
    // the store keeps each version of an object, so here the digest of what came is another one
    await sql()`update objects set sha256 = decode(${digestOf('the PLAN')}, 'hex') where id = ${file.id}`
    const answer = await load('/archive')
    const whole = await answer.arrayBuffer().then((bytes) => { try { return Object.keys(unzipSync(new Uint8Array(bytes))) } catch { return 'broken' } }, () => 'ended')
    expect(['broken', 'ended']).toContain(whole as string)
  })
})
