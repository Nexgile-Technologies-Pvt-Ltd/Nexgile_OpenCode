/** Two people at the same moment, and a large map: 1,000 entries in a project (CMP-5). Run by `bun run test:platform studio/company-map/__tests__/map-races`. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { putDrafts, type CompanyFind } from '../../../company-map/drafts.ts'
import { from, WORDS } from '../../../company-map/__tests__/company-world.ts'
import { closePackageReading } from '../../reading/index.ts'
import { copiesWorld, fill, SMALL, type CopiesWorld } from './copies-world.ts'

const N = 1_000
const TIMES = 12
let t: CopiesWorld
let m: CopiesWorld['m']
beforeAll(async () => {
  t = await copiesWorld('map-races')
  ;({ m } = t)
}, 120_000)
afterAll(async () => {
  closePackageReading()
  await t?.m.w.close()
}, 60_000)

describe('two at the same moment', () => {
  test('both take: one saves, the other hears that there is a newer version, and a second press writes nothing', async () => {
    await t.empty()
    await fill(t)
    const id = await t.project()
    const answers = await Promise.all([t.takeCall(id, ['number/turnover']), t.takeCall(id, ['number/turnover'], {}, m.owner), t.takeCall(id, ['link/belongs-to'])])
    expect(answers.map(({ status, body }) => body.error?.details.reason ?? status).sort()).toEqual([200, 'newer_version', 'newer_version'])
    expect(await t.version(id)).toBe(2)
  })

  test('somebody approves another text while a person looks: nothing is taken that they did not see', async () => {
    await t.empty()
    await fill(t)
    const id = await t.project()
    const { entries, projectVersion: base } = await t.effect(id, ['number/turnover'])
    await t.change('number/turnover', { formula: 'sum(amount) * 2' })
    const body = { entries: entries.map(({ kind, id: entry, at }) => ({ kind, id: entry, at })), base }
    await t.refused(t.call(m.editor, 'POST', `/projects/${id}/company-map/take`, body), 409, { reason: 'newer_map' })
    expect(await t.version(id)).toBe(1)
  })

  test('two projects give the same number with two formulas: both are there, whoever is first', async () => {
    await t.empty()
    await fill(t)
    const file = (formula: string) => ({ path: 'ontology/numbers/discount.yaml', content: `id: discount\ntitle: Discount\nobject: invoice\nformula: ${formula}\nunit: EUR\nday: day\nstate: draft\nsource: { kind: person, ref: "person:x@a.test" }\nowner: role:sales\nvalid: { from: 2026-01-01, until: null }\n` })
    const ids = await Promise.all(['sum(amount) / 10', 'sum(amount) / 20', 'sum(amount) / 30'].map(async (formula, n) => t.project([...SMALL, file(formula)], m.editor, `Project ${n}`)))
    // a number over a table that the map has: the project does not have the table, and needs not bring it
    const answers = await Promise.all(ids.map((id) => t.giveCall(id, ['number/discount'])))
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200])
    const entry = await m.entry('number/discount', m.owner)
    expect([entry.content.formula, ...entry.proposals.map(({ changes }) => changes.find(({ path }) => path[0] === 'formula')!.after)].sort()).toEqual(['sum(amount) / 10', 'sum(amount) / 20', 'sum(amount) / 30'])
  })
})

test(`a map with ${N} entries: a project takes all of them in one step, and each page answers within a second`, async () => {
  await t.empty()
  const env = { audit: m.w.deps.auditSink, now: m.w.deps.now }
  const act = { audit: { type: 'system' as const, id: null }, meta: { requestId: null, ip: null, userAgent: null } }
  const finds: CompanyFind[] = Array.from({ length: N }, (_, n) => {
    const words = n < N / 5 ? WORDS.object(`entry-${n}`) : { ...WORDS.number(`entry-${n}`), object: `entry-${n % (N / 5)}` }
    const source = n % (N / 5) % 2 === 0 ? 'crm' : 'erp'
    return { kind: n < N / 5 ? 'object' : 'number', content: { ...words, id: `entry-${n}`, title: `Entry ${n} „Ä“ <b>`, source: from(source, `t.${n}`), ...(n < N / 5 && { questions: { connection: source, rows: [{ who: 'role:sales', all: true }] } }) } as CompanyFind['content'], area: null } as CompanyFind
  })
  await m.inA((tx) => putDrafts(env, tx, act, { userId: m.owner.userId, standing: { role: 'owner' }, isPerson: false }, { from: 'from-sql', finds, standing: { owner: 'role:sales-lead', valid: { from: '2026-01-01', until: null } } } as never))
  // approving them one page after the other is what the map's own tests do
  const [org, sql] = [m.c.orgA.id, m.w.t.admin]
  await sql`update company_map_entries set state = 'approved', counts = true where org_id = ${org}`
  await sql`
    insert into company_map_texts (org_id, kind, entry_id, from_version, to_version, state, revision, content, digest, meaning, about, title, owner, area, risk, rank, alone, sources, words, names, own, needs, changed, updated_at)
    select org_id, kind, entry_id, 1, null, 'approved', revision, content, digest, 'sha256:' || encode(sha256(convert_to(entry_id, 'UTF8')), 'hex'),
      '{"approved": {"by": {"kind": "person", "id": "person:x", "roles": []}, "at": "2026-01-01T00:00:00.000Z", "digest": "x"}}', title, owner, area, risk, rank, alone, sources, words, names, own, needs, 1, now() from company_map_entries where org_id = ${org}`
  await sql`insert into company_map_versions (org_id, version, decision, made_by, made_at, entries, note) values (${org}, 1, 'approve', ${m.owner.userId}, '2026-02-01T00:00:00.000Z', ${N}, '')`
  await sql`update company_maps set version = 1, version_at = '2026-02-01T00:00:00.000Z' where org_id = ${org}`
  await m.w.t.admin`analyze company_map_entries, company_map_texts, company_map_versions`
  const id = await t.project()
  const names = finds.map(({ kind, content }) => `${kind}/${content.id}`)
  const timed = async <R>(what: string, work: () => Promise<R>): Promise<R> => { const begun = performance.now(); const result = await work(); console.info(`${what}: ${Math.round(performance.now() - begun)} ms`); return result }
  const effect = await timed(`what ${N} entries change`, () => t.effect(id, names))
  expect([effect.entries.length, effect.refused]).toEqual([N, []])
  await timed(`taking ${N} entries, with the look before`, () => t.take(id, names))
  const states = await t.states(id)
  expect([states.length, states.every((one) => one.endsWith(' same'))]).toEqual([N, true])
  await t.change('number/entry-999', { formula: 'sum(amount) * 2' })
  await t.change('object/entry-1', { description: 'Another table.' })

  const slow: unknown[] = []
  for (const who of [m.owner, m.editor]) for (const [what, read] of [
    ['the page of the project', () => t.ofProject(id, who)], ['a search', () => t.entries(id, '?search=entry%2077', who)], ['the page of the map', () => t.projects(who)], ['who uses it', () => t.uses('number/entry-999', who)],
    ['what the newer version changes', () => t.effect(id, [], {}, who)],
  ] as Array<[string, () => Promise<unknown>]>) {
    const times: number[] = []
    for (let n = 0; n < TIMES; n++) { const begun = performance.now(); await read(); times.push(performance.now() - begun) }
    times.sort((a, b) => a - b)
    console.info(`${what}: median ${Math.round(times[TIMES / 2]!)} ms, p95 ${Math.round(times[Math.ceil(TIMES * 0.95) - 1]!)} ms`)
    if (times[Math.ceil(TIMES * 0.95) - 1]! > 1_000) slow.push([what, Math.round(times[Math.ceil(TIMES * 0.95) - 1]!)])
  }
  expect(slow).toEqual([])
  expect((await t.effect(id, [])).entries.map(({ kind, id: entry }) => `${kind}/${entry}`).sort()).toEqual(['number/entry-999', 'object/entry-1'])
  await t.take(id, [])
  expect((await t.states(id)).every((one) => one.endsWith(' same'))).toBe(true)
}, 240_000)
