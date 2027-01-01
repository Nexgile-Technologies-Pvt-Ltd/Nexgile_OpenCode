/** PRV-4 (#2479) on a real PostgreSQL: "Under load" on the page Quality, worked out of the record of questions over several sources. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { MapUnderLoad } from '@nexgile/platform-client'
import { type QualityWorld, qualityWorld } from './quality-world.ts'

let q: QualityWorld
let P: QualityWorld['P']
beforeAll(async () => { q = await qualityWorld(); P = q.P }, 120_000)
afterAll(async () => { await q?.close() }, 60_000)
beforeEach(async () => { await q.w.w.t.admin`delete from data_questions_across` })

const MINUTE = 60_000
const DAY = 86_400_000
interface Row { by?: string; agoMs?: number; ms?: number | null; state?: string; reason?: string | null; parts?: object[]; together?: object | null; orgId?: string }
/** A question that was asked some time ago, as the record holds it. */
const asked = async ({ by = P.editor.userId, agoMs = 0, ms = 1_000, state = 'ok', reason = null, parts = [{ rows: 10 }, { rows: 20 }], together = { ms: 100, bytes: 1_000, memoryBytes: 50_000_000 }, orgId = q.w.A }: Row) => {
  const at = new Date(Math.floor(q.w.w.clock.now / (10 * MINUTE)) * 10 * MINUTE - agoMs)
  await q.w.w.t.admin`
    insert into data_questions_across (org_id, id, user_id, title, question, state, reason, parts, together, ms, asked_at, seen_at)
    values (${orgId}, ${Bun.randomUUIDv7()}, ${by}, 'Secret title', 'Secret question', ${state}, ${reason}, ${JSON.stringify(parts)}::text::json, ${together === null ? null : JSON.stringify(together)}::text::json, ${ms}, ${at}, ${at})`
  return at.toISOString()
}
const load = () => q.ok<MapUnderLoad>(q.send(P.admin, 'GET', '/load'))
const part = (reason: string) => ({ state: 'failed', reason: 'part', together: null, parts: [{ rows: null, reason }] })

describe('how questions over several sources went', () => {
  test('says nothing where nobody has asked any', async () => {
    expect(await load()).toEqual({ days: 30, most: null, away: null, stopped: 0, largest: null })
  })

  test('counts people and not questions, in the ten minutes in which the most of them asked', async () => {
    // one person with many questions
    for (let n = 0; n < 5; n++) await asked({ agoMs: 30 * MINUTE, ms: 9_000 })
    const at = await asked({ agoMs: 60 * MINUTE, ms: 2_900 })
    for (const [n, who] of [P.admin, P.viewer, q.fiona].entries()) await asked({ by: who.userId, agoMs: 60 * MINUTE, ms: 1_000 + n })
    // without an answer, from one source alone, and too long ago: none of them counts
    for (const who of [P.editor, P.admin, P.viewer, q.fiona, P.owner]) {
      await asked({ by: who.userId, agoMs: 90 * MINUTE, state: 'refused', reason: 'not_possible', together: null })
      await asked({ by: who.userId, agoMs: 120 * MINUTE, together: null })
      await asked({ by: who.userId, agoMs: 31 * DAY })
    }
    expect((await load()).most).toEqual({ people: 4, answers: 4, at, ms: 2_900 })
  })

  test('says how fast people heard that a source is away, and no other reason is one', async () => {
    for (const ms of [200, 5_000]) await asked({ ...part('not_reachable'), ms })
    await asked({ ...part('connection_lost'), ms: 1_000 })
    for (const reason of ['sign_in', 'bytes', 'no_right']) await asked({ ...part(reason), ms: 60_000 })
    await asked({ state: 'stopped', reason: 'lost', ms: null, together: null })
    await asked({ state: 'stopped', reason: 'stopped', ms: 50, together: null })
    expect(await load()).toMatchObject({ most: null, away: { questions: 3, ms: 5_000 }, stopped: 1, largest: null })
  })

  test('names the largest by what went through the closed process', async () => {
    await asked({ together: { ms: 500, bytes: 9e9, memoryBytes: 262_144_000 }, parts: [{ rows: 5_000_000 }, { rows: 12 }, { rows: null }] })
    await asked({ together: { ms: 900, bytes: 1_000, memoryBytes: 300_000_000 }, parts: [{ rows: 6_000_000 }] })
    expect((await load()).largest).toEqual({ rows: 5_000_012, ms: 500, memoryBytes: 262_144_000 })
  })

  test('is for whoever looks after the sources, and holds nothing of another organisation', async () => {
    await asked({ orgId: q.x.c.orgB.id, by: q.x.outsider.userId })
    expect((await load()).most).toBeNull()
    const at = await asked({})
    const answer = await q.send(P.admin, 'GET', '/load')
    expect([answer.status, answer.body.most.at, answer.text.includes('Secret')]).toEqual([200, at, false])
    expect((await q.send(P.owner, 'GET', '/load')).status).toBe(200)
    // how many ask, and how long a source takes, tells of sources that not everybody may see
    for (const who of [P.editor, P.viewer]) expect((await q.send(who, 'GET', '/load')).status).toBe(403)
    expect((await q.send(q.x.outsider, 'GET', '/load')).status).toBe(404)
    expect((await q.send(P.admin, 'GET', '/load?days=90')).status).toBe(400)
  })
})
