/**
 * QAL-2 against PostgreSQL: a push changed the lines that a source of a text names, and somebody answered the difference about them. Nobody
 * is asked about these lines once more (still-right.ts, source-changes/known-differences.ts):
 *
 * - "The code is wrong" and "The text is wrong": the source is in no list and no count of what waits, and the list says how many are decided.
 *   Taken back it waits again, and so it does when the lines change once more.
 * - "It is not a difference", and a text that follows the code by now: that was "Still right" already, with who said it and why.
 * - Not where the push changed more below the source than the difference is about, nor for lines that are gone.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { PageAlerts, RequirementSourceList, SourcesToCheck, type RequirementSource } from '@nexgile/platform-client'
import { answeredOrWaiting } from '../../../test/helpers/at-once.ts'
import { wordingKey } from '../../specs/rule-certainty.ts'
import { changedSourcesOf } from '../../specs/source-changes/rows.ts'
import { useShownSourcesSwitch } from '../../specs/source-changes/switch.ts'
import { A, app, byAutomation, byPullRequest, code, CODE, decide, GITHUB, nextTest, one, org, P, push, record, reopen, requirement, scene, w, write, REQUIREMENTS, type Scene } from './differences-world.ts'
import { follows, startWorkWorld, stopWorkWorld } from './differences-work-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => startWorkWorld('dfr'), 120_000)
afterAll(stopWorkWorld, 60_000)
const shown = { sources: true, code: true, frames: true, configRows: true, measurements: true, shared: true, differences: true }
beforeEach(async () => {
  await nextTest()
  useShownSourcesSwitch(() => shown)
})

const RULE = 'The shop SHALL keep a saved basket for 90 days.'
/** The lines 4 to 7 of the scene's job, with its number. */
const linesOf = (days: number, rest = '') => [...CODE(days).split('\n').slice(3, 7), ...(rest ? [rest] : [])].join('\n')

interface Named {
  /** What the lines 4 to 7 said when the text was written. */
  was?: string
  now?: string | null
  state?: 'changed' | 'gone' | 'wrong'
  proposed?: boolean
}
/** Four lines of the job as a source of the criterion 2.2, which a push changed a minute ago. */
async function named(s: Scene, { was = linesOf(90), now = linesOf(60), state = 'changed', proposed = false }: Named = {}): Promise<string> {
  const id = Bun.randomUUIDv7()
  const at = new Date(w.clock.now - 60_000)
  const has = state === 'changed'
  await w.t.admin`
    insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
    values (${id}, ${A}, ${s.projectId}, ${s.requirements}, '2.2', ${RULE}, 'code', ${wordingKey(RULE)}, 'agent', ${at}, ${proposed ? null : at})`
  await w.t.admin`
    insert into requirement_source_code (source_id, org_id, project_id, repository_id, repository, path, line_from, line_to, commit_sha, lines, state, checked_at, now_path, now_commit_sha, now_line_from, now_line_to, now_lines, changed_at)
    values (${id}, ${A}, ${s.projectId}, ${s.at}, ${GITHUB}, ${s.file}, 4, 7, ${'a'.repeat(40)}, ${was}, ${state}, ${at},
      ${has ? s.file : null}, ${has ? s.commit : null}, ${has ? 4 : null}, ${has ? 7 : null}, ${has ? now : null}, ${state === 'wrong' ? null : at})`
  return id
}
/** The difference between the criterion and the number, and a source that names four lines around it. */
async function asked(o: Named = {}): Promise<{ s: Scene; id: string }> {
  const s = await scene()
  await record(s, byAutomation(s), { question: 'How long is a basket kept?', passages: [requirement(s)], code: [code(s)] })
  return { s, id: await named(s, o) }
}
const sourceOf = async (s: Scene, id: string): Promise<RequirementSource> => RequirementSourceList.parse((await app.call(P.editor, 'GET', `${org()}/documents/${s.requirements}/sources`)).body).items.find((x) => x.id === id)!
const toCheck = async (s: Scene, search = '', who = P.editor) => SourcesToCheck.parse((await app.call(who, 'GET', `${org()}/spec-projects/${s.projectId}/sources-to-check${search}`)).body)
/** What waits: in the list with its numbers, on the page of the document and on Home, and before an approval. */
async function waiting(s: Scene): Promise<{ list: string[]; counts: SourcesToCheck['counts']; page: number; approval: number }> {
  const { items, counts } = await toCheck(s)
  const alerts = PageAlerts.parse((await app.call(P.editor, 'GET', `${org()}/documents/${s.requirements}/alerts`)).body)
  const all = await w.t.db.withOrg(A, (tx) => changedSourcesOf(tx, [s.requirements, s.design]))
  return { list: items.map((i) => i.source.id), counts, page: alerts.items.find((a) => a.kind === 'source_changed')?.count ?? 0, approval: all.get(s.requirements) ?? 0 }
}
const one1 = (id: string) => ({ list: [id], counts: { all: 1, approved: 0, hidden: 0 }, page: 1, approval: 1 })
const none = { list: [], counts: { all: 0, approved: 0, hidden: 0 }, page: 0, approval: 0 }
const decided = { ...none, counts: { ...none.counts, decided: 1 } }
const answer = async (s: Scene, body: Parameters<typeof decide>[2]) => {
  const res = await decide(s, P.editor, body)
  expect([res.status, res.body?.error ?? null]).toEqual([200, null])
}
const kept = async (id: string) =>
  ((await w.t.admin`select x.state, x.lines, x.now_lines as now, r.confirmed_by as by, r.confirm_note as note, r.quote_sha256 is not null as named from requirement_sources r join requirement_source_code x on x.source_id = r.id where r.id = ${id}`) as Array<Record<string, unknown>>)[0]!

describe('which side is wrong is decided, and its change is still to come', () => {
  for (const said of ['code_wrong', 'text_wrong'] as const) {
    test(`"${said}": the source waits for nobody, the list says that one is decided; taken back it waits again`, async () => {
      const { s, id } = await asked()
      expect(await waiting(s)).toEqual(one1(id))
      await answer(s, { answer: 'asked', userId: P.owner.userId })
      expect(await waiting(s)).toEqual(one1(id))
      await answer(s, { answer: said })
      expect(await waiting(s)).toEqual(decided)
      expect((await toCheck(s, `?document=${s.requirements}`)).counts).toEqual(decided.counts)
      expect((await toCheck(s, `?document=${s.design}`)).counts).toEqual(none.counts)
      expect((await toCheck(s, '', P.viewer)).counts).toEqual(decided.counts)
      // nobody said that the lines are right: the text rests on the old ones still
      expect(await kept(id)).toMatchObject({ state: 'changed', lines: linesOf(90), by: null })
      expect((await sourceOf(s, id)).code?.state).toBe('changed')
      expect((await reopen(s, P.editor)).status).toBe(200)
      expect(await waiting(s)).toEqual(one1(id))
    })
  }

  test('the others of the document wait as before, page by page', async () => {
    const { s } = await asked()
    const more: string[] = []
    await answer(s, { answer: 'code_wrong' })
    for (const file of ['jobs/a.ts', 'jobs/b.ts', 'jobs/c.ts']) {
      const id = await named(s)
      await w.t.admin`update requirement_source_code set path = ${file}, now_path = ${file} where source_id = ${id}`
      more.push(id)
    }
    const first = await toCheck(s, '?limit=2')
    const second = await toCheck(s, `?limit=2&cursor=${first.nextCursor}`)
    expect([...first.items, ...second.items].map((i) => i.source.id).sort()).toEqual([...more].sort())
    expect([first.counts, second.nextCursor]).toEqual([{ all: 3, approved: 0, hidden: 0, decided: 1 }, null])
  })

  test('lines that are gone, or that never stood there, wait for a person whatever was decided', async () => {
    for (const state of ['gone', 'wrong'] as const) {
      const { s, id } = await asked({ state })
      await answer(s, { answer: 'code_wrong' })
      expect([state, (await waiting(s)).list]).toEqual([state, [id]])
    }
  })

  test('an answer before the merge says nothing about the default branch, and neither does one while differences are switched off', async () => {
    const s = await scene()
    await record(s, byPullRequest(s, { merged: false }), { question: 'How long is a basket kept?', passages: [requirement(s)], code: [code(s)] })
    const id = await named(s)
    await answer(s, { answer: 'code_wrong' })
    expect(await waiting(s)).toEqual(one1(id))

    const { s: other, id: own } = await asked()
    await answer(other, { answer: 'code_wrong' })
    useShownSourcesSwitch(() => ({ ...shown, differences: false }))
    expect((await waiting(other)).list).toEqual([own])
  })

  test('the code is put right: the difference has ended, and who looks at the new lines says whether they are right', async () => {
    const { s, id } = await asked()
    await answer(s, { answer: 'code_wrong' })
    await push(s, { [s.file]: CODE(90) })
    await follows()
    expect((await one(s)).state).toBe('gone')
    // the lines are not followed in this suite: what matters is that nothing holds the source back
    expect((await waiting(s)).list).toEqual([id])
    expect(await kept(id)).toMatchObject({ state: 'changed', by: null })
  })
})

describe('the answer was "Still right" already', () => {
  test('"It is not a difference": the lines of now are what the text rests on, with who said it and why', async () => {
    const { s, id } = await asked()
    await answer(s, { answer: 'not_a_difference', reason: 'The other thirty days are in the archive.' })
    expect(await waiting(s)).toEqual(none)
    expect(await kept(id)).toEqual({ state: 'checked', lines: linesOf(60), now: null, by: P.editor.userId, note: 'The other thirty days are in the archive.', named: true })
    expect(await sourceOf(s, id)).toMatchObject({ code: { state: 'checked', text: linesOf(60), commit: s.commit }, confirmed: { byName: expect.any(String), note: 'The other thirty days are in the archive.' } })
    const events = (await w.t.admin`select actor_id::text as by, details ->> 'document_id' as document from audit_events where org_id = ${A} and action = 'specs.source.confirmed' and details ->> 'project_id' = ${s.projectId}`) as Array<Record<string, string>>
    expect(events).toEqual([{ by: P.editor.userId, document: s.requirements }])
    // opened again: nobody asks about lines that nobody changed since
    expect((await reopen(s, P.editor)).status).toBe(200)
    expect((await waiting(s)).list).toEqual([])
  })

  test('"It is not a difference", said while the document is saved: the answer waits for the document, and does not hold what the saving asks for next (#2487)', async () => {
    const { s, id } = await asked()
    let said: ReturnType<typeof decide>
    await w.t.admin.begin(async (tx) => {
      await tx`set local lock_timeout = '500ms'`
      await tx`select 1 from spec_documents where id = ${s.requirements} for no key update`
      said = decide(s, P.editor, { answer: 'not_a_difference', reason: 'They are in the archive.' })
      expect(await answeredOrWaiting(w, said)).toBe('waiting')
      await tx`select 1 from drift_differences where project_id = ${s.projectId} for no key update`
    })
    expect((await said!).status).toBe(200)
    expect((await kept(id)).state).toBe('checked')
  })

  test('"The text is wrong", and the text says it by now', async () => {
    const { s, id } = await asked()
    await answer(s, { answer: 'text_wrong', reason: 'Sixty is enough.' })
    expect(await kept(id)).toMatchObject({ state: 'changed' })
    await write(s.requirements, REQUIREMENTS('60 days'))
    await follows()
    expect((await one(s)).state).toBe('gone')
    expect(await kept(id)).toMatchObject({ state: 'checked', lines: linesOf(60), by: P.editor.userId, note: 'Sixty is enough.' })
    expect(await waiting(s)).toEqual(none)
  })

  test('the text was rewritten before anybody answered: nobody said that the lines are right', async () => {
    const { s, id } = await asked()
    await write(s.requirements, REQUIREMENTS('60 days'))
    await follows()
    expect((await one(s)).state).toBe('gone')
    expect((await waiting(s)).list).toEqual([id])
  })

  test('the push changed more of the lines than the difference is about: a person looks at the rest', async () => {
    const { s, id } = await asked({ was: linesOf(90).replace('_MS = 24', '_MS = 23') })
    await answer(s, { answer: 'not_a_difference', reason: 'Both are fine' })
    expect((await waiting(s)).list).toEqual([id])
    expect(await kept(id)).toMatchObject({ state: 'changed', by: null })
  })

  test('a source that an agent proposed and nobody accepted, and one that was taken away, stay as they are', async () => {
    const { s, id } = await asked({ proposed: true })
    const gone = await named(s)
    await w.t.admin`update requirement_sources set removed_at = now(), removed_by = ${P.owner.userId} where id = ${gone}`
    await answer(s, { answer: 'not_a_difference', reason: 'Both are fine' })
    expect([(await kept(id)).state, (await kept(gone)).state]).toEqual(['changed', 'changed'])
  })
})
