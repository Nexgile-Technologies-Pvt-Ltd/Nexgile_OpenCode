/**
 * QAL-2 against PostgreSQL, through the routes: the lines that a source of a text names were changed, and they do not do what the text says.
 *
 * - "No longer right" writes them down as a difference, once, with both values; the source names it from then on.
 * - While it waits, or somebody said that the code is wrong, nobody can say that these lines are still right; after another answer they can.
 * - Other lines of the file, another repository and a request that is not merged say nothing about a source.
 * - Who may say it; lines that changed again, that are gone or cannot be compared; words of now for lines that no push changed; the switch.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { DifferenceFromSource, RequirementSource, RequirementSourceList, SourcesToCheck } from '@nexgile/platform-client'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import { wordingKey } from '../../specs/rule-certainty.ts'
import { useShownSourcesSwitch } from '../../specs/source-changes/switch.ts'
import { A, app, audited, byPullRequest, code, CODE, decide, failure, follow, GITHUB, list, nextTest, off, on, one, org, P, push, record, reopen, requirement, scene, startWorld, stopWorld, w, write, REQUIREMENTS, type Scene } from './differences-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => startWorld('dff'), 120_000)
afterAll(() => stopWorld(), 60_000)
beforeEach(async () => {
  await nextTest()
  // the world makes a second app with differences off, and the last one made says what is shown
  useShownSourcesSwitch(() => ({ sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true, differences: on.differences }))
})

const RULE = 'The shop SHALL keep a saved basket for 90 days.'
const LINE = (days: number) => `const KEEP_DAYS = ${days}`

interface Named {
  /** The lines when the text was written, and since a push changed them; without it no push did. */
  now?: string | null
  state?: 'checked' | 'changed' | 'gone'
  from?: number
  words?: string
  repository?: string | null
  days?: number
}
/** Lines of the scene's job as a source of the criterion 2.2: they had 90 days, and have 60 since a push. */
async function named(s: Scene, o: Named = {}): Promise<{ id: string; changedAt: string }> {
  const { state = 'changed', from = 6, words = RULE, days = 90 } = o
  const now = o.now === undefined ? LINE(60) : o.now
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now - 60_000)
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    values (${id}, ${A}, ${s.projectId}, ${s.requirements}, '2.2', ${words}, 'code', ${wordingKey(words)}, 'agent', ${at}, ${at})`
  const changed = state === 'changed'
  await w.t.admin`
    insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at, now_path, now_commit_sha, now_line_from, now_line_to, now_lines, changed_at)
    values (${id}, ${A}, ${s.projectId}, ${o.repository === undefined ? s.at : o.repository}, ${GITHUB}, ${s.file}, ${from}, ${from}, ${changed ? 'a'.repeat(40) : s.commit}, ${changed ? LINE(days) : LINE(60)}, ${state}, ${at},
      ${changed ? s.file : null}, ${changed ? s.commit : null}, ${changed ? from : null}, ${changed ? from : null}, ${changed ? now : null}, ${state === 'checked' ? null : at})`
  return { id, changedAt: at.toISOString() }
}
const at = (s: Scene, id: string, rest = '') => `${org()}/documents/${s.requirements}/sources/${id}${rest}`
const noLonger = (s: Scene, who: Person, id: string, body: Record<string, unknown>, of = app) => of.call(who, 'POST', at(s, id, '/difference'), body)
const stillRight = (s: Scene, who: Person, id: string, changedAt: string) => app.call(who, 'POST', at(s, id, '/confirm'), { changedAt })
async function sourceOf(s: Scene, id: string, who = P.viewer): Promise<RequirementSource> {
  const res = await app.call(who, 'GET', `${org()}/documents/${s.requirements}/sources`)
  expect(res.status).toBe(200)
  return RequirementSourceList.parse(res.body).items.find((x) => x.id === id)!
}
const toCheck = async (s: Scene, who: Person) => SourcesToCheck.parse((await app.call(who, 'GET', `${org()}/spec-projects/${s.projectId}/sources-to-check`)).body)

describe('no longer right', () => {
  test('writes both sides down once, with their values, and the source names the difference', async () => {
    const s = await scene()
    const { id, changedAt } = await named(s)
    expect((await sourceOf(s, id)).difference).toBeUndefined()
    const res = await noLonger(s, P.editor, id, { changedAt })
    expect([res.status, res.body.error ?? null]).toEqual([200, null])
    expect(DifferenceFromSource.parse(res.body)).toEqual({ number: 1, state: 'open', isNew: true })
    await follow()
    const d = await one(s)
    expect(d.question).toBe('2.2 says 90, and clear-baskets.ts has 60 since its lines were changed: which of the two is right?')
    expect(d.places.map((p) => [p.kind, p.anchor, p.says, p.value, p.code?.path ?? null, p.code?.lineFrom ?? null])).toEqual([
      ['requirement', '2.2', RULE, '90', null, null],
      ['code', null, LINE(60), '60', s.file, 6],
    ])
    expect((await sourceOf(s, id)).difference).toEqual({ number: 1, state: 'open' })
    expect((await toCheck(s, P.editor)).items.map((i) => i.source.difference)).toEqual([{ number: 1, state: 'open' }])
    // pressed twice, or by somebody else: the same one
    expect((await noLonger(s, P.owner, id, { changedAt })).body).toEqual({ number: 1, state: 'open', isNew: false })
    expect(await list(s)).toHaveLength(1)
    expect((await audited(s)).map((r) => [r.action, r.actor])).toEqual([['found', P.editor.userId]])
  })

  test('one that a check found already is answered, whatever somebody decided about it', async () => {
    const s = await scene()
    const { id, changedAt } = await named(s)
    await record(s, byPullRequest(s), { question: 'How long is a basket kept?', passages: [requirement(s)], code: [code(s)] })
    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'Ninety days were agreed.' })).status).toBe(200)
    const res = await noLonger(s, P.editor, id, { changedAt })
    expect([res.status, res.body]).toEqual([200, { number: 1, state: 'code_wrong', isNew: false }])
  })

  test('lines that no push changed, read beside new words of the rule', async () => {
    const s = await scene()
    const { id } = await named(s, { state: 'checked', words: 'The shop SHALL keep a saved basket for 60 days.' })
    // the text has other words than the source was named for: the page shows both
    const again = await noLonger(s, P.editor, id, { words: 'The shop SHALL keep a saved basket for 30 days.' })
    expect(failure(again)).toEqual([409, 'conflict', 'changed_again'])
    const { anchorText } = await sourceOf(s, id)
    const res = await noLonger(s, P.editor, id, { words: anchorText })
    expect([res.status, res.body]).toEqual([200, { number: 1, state: 'open', isNew: true }])
    const d = await one(s)
    expect(d.question).toBe('clear-baskets.ts does something else than 2.2 says: which of the two is right?')
    expect(d.places.map((p) => p.kind)).toEqual(['requirement', 'code'])
  })

  test('who may say it: as "Still right"; nobody of another organisation, and nobody who only reads or comments', async () => {
    const s = await scene()
    const { id, changedAt } = await named(s)
    const status = async (who: Person) => (await noLonger(s, who, id, { changedAt })).status
    expect([await status(P.viewer), await status(P.commenter), await status(P.outsider)]).toEqual([403, 403, 404])
    expect(await list(s)).toEqual([])
    expect(failure(await noLonger(s, P.editor, Bun.randomUUIDv7(), { changedAt }))[0]).toBe(404)
    // neither, and both
    for (const body of [{}, { changedAt, words: RULE }]) expect((await noLonger(s, P.editor, id, body)).status).toBe(400)
  })

  test('lines that changed again, that are gone, and whose repository is not connected any more', async () => {
    const s = await scene()
    const changed = await named(s)
    expect(failure(await noLonger(s, P.editor, changed.id, { changedAt: new Date(w.clock.now - 3_600_000).toISOString() }))).toEqual([409, 'conflict', 'changed_again'])
    const gone = await named(s, { state: 'gone' })
    expect(failure(await noLonger(s, P.editor, gone.id, { changedAt: gone.changedAt }))).toEqual([409, 'conflict', 'no_lines'])
    const elsewhere = await named(s, { repository: null })
    expect(failure(await noLonger(s, P.editor, elsewhere.id, { changedAt: elsewhere.changedAt }))).toEqual([409, 'conflict', 'repository_not_connected'])
    expect(await list(s)).toEqual([])
  })

  test('while differences are switched off nothing is written down, and no source names one', async () => {
    const s = await scene()
    const { id, changedAt } = await named(s)
    expect((await noLonger(s, P.editor, id, { changedAt }, off)).body.error).toMatchObject({ code: 'feature_disabled', details: { flag: 'specs.drift_differences' } })
    expect(await list(s)).toEqual([])
    // one that was written down before they were switched off is not told, and refuses nothing
    expect((await noLonger(s, P.editor, id, { changedAt })).status).toBe(200)
    on.differences = false
    expect((await sourceOf(s, id)).difference).toBeUndefined()
    expect((await stillRight(s, P.editor, id, changedAt)).status).toBe(200)
  })
})

describe('still right', () => {
  test('is refused while the difference waits and while the code is said to be wrong; after the text was said to be wrong it is not', async () => {
    const s = await scene()
    const { id, changedAt } = await named(s)
    expect((await noLonger(s, P.editor, id, { changedAt })).status).toBe(200)
    const waits = await stillRight(s, P.editor, id, changedAt)
    expect(failure(waits)).toEqual([409, 'conflict', 'known_difference'])
    expect(waits.body.error.details).toEqual({ reason: 'known_difference', difference: 1, state: 'open' })

    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'Ninety days were agreed.' })).status).toBe(200)
    expect((await sourceOf(s, id)).difference).toEqual({ number: 1, state: 'code_wrong' })
    const wrong = await stillRight(s, P.owner, id, changedAt)
    expect(wrong.body.error).toMatchObject({ code: 'conflict', details: { state: 'code_wrong', difference: 1 } })
    expect(wrong.body.error.message).toContain('Difference 1 says that this code is wrong')
    // the text rests on the old lines still
    const [row] = (await w.t.admin`select r.confirmed_at as at, x.lines, x.state from requirement_sources r join requirement_source_code x on x.source_id = r.id where r.id = ${id}`) as Array<{ at: Date | null; lines: string; state: string }>
    expect(row).toEqual({ at: null, lines: LINE(90), state: 'changed' })

    expect((await reopen(s, P.editor)).status).toBe(200)
    expect((await decide(s, P.editor, { answer: 'not_a_difference', reason: 'The rest is kept by another job.' })).status).toBe(200)
    expect((await sourceOf(s, id)).difference).toBeUndefined()
    const right = await stillRight(s, P.editor, id, changedAt)
    expect([right.status, right.body.error ?? null]).toEqual([200, null])
    expect(RequirementSource.parse(right.body)).toMatchObject({ code: { state: 'checked', text: LINE(60) }, confirmed: { byName: expect.any(String) } })
  })

  test('is not refused for other lines of the same file, nor while the difference is only in a request that nobody merged', async () => {
    const s = await scene()
    await record(s, byPullRequest(s), { question: 'How long is a basket kept?', passages: [requirement(s)], code: [code(s)] })
    const other = await named(s, { from: 12 })
    const same = await named(s)
    expect((await sourceOf(s, other.id)).difference).toBeUndefined()
    expect((await sourceOf(s, same.id)).difference).toEqual({ number: 1, state: 'open' })
    expect((await stillRight(s, P.editor, other.id, other.changedAt)).status).toBe(200)

    const before = await scene()
    await record(before, byPullRequest(before, { merged: false }), { question: 'How long is a basket kept?', passages: [requirement(before)], code: [code(before)] })
    const { id, changedAt } = await named(before)
    expect((await sourceOf(before, id)).difference).toBeUndefined()
    expect((await stillRight(before, P.editor, id, changedAt)).status).toBe(200)
  })

  test('once the code says what the text says again, the difference is gone and nothing is refused', async () => {
    const s = await scene()
    const { id, changedAt } = await named(s)
    expect((await noLonger(s, P.editor, id, { changedAt })).status).toBe(200)
    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'Ninety days were agreed.' })).status).toBe(200)
    await push(s, { [s.file]: CODE(90) })
    expect((await one(s)).state).toBe('gone')
    expect((await sourceOf(s, id)).difference).toBeUndefined()
  })

  test('a text that was rewritten to what the code does: nothing is refused either', async () => {
    const s = await scene()
    const { id, changedAt } = await named(s)
    expect((await noLonger(s, P.editor, id, { changedAt })).status).toBe(200)
    await write(s.requirements, REQUIREMENTS('60 days'))
    await follow()
    expect((await sourceOf(s, id)).difference).toBeUndefined()
    expect((await one(s)).state).toBe('gone')
  })
})
