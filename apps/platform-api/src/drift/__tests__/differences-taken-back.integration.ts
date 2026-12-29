/**
 * QAL-1 on PostgreSQL, with OPS-01's fake GitHub and PLT-06's fake GitLab on real Git repositories: a push that takes a change back ends the
 * differences that were found after it, also where the values of the sides do not tell (drift/differences/taken-back.ts). Each case that
 * nobody can be sure of still waits for a person. Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrgTx } from '@nexgile/db'
import { wordingKey } from '../../specs/rule-certainty.ts'
import { followCodeOfDifferences } from '../differences/follow-code.ts'
import { A, app, byAutomation, byPullRequest, code, CODE, commit, decide, design, env, git, headOf, nextTest, one, org, P, push, record, reopen, scene, w, write, type Host, type Scene } from './differences-world.ts'
import { follows, startWorkWorld, stopWorkWorld } from './differences-work-world.ts'

setDefaultTimeout(60_000)
beforeAll(() => startWorkWorld('qal1b'), 120_000)
afterAll(stopWorkWorld, 60_000)
beforeEach(nextTest)

const ok = (res: { status: number; body: any }, status = 200) => {
  expect([res.status, res.body?.error ?? null]).toEqual([status, null])
  return res.body
}

const RULES = {
  'REQ-CLN-001': 'A basket that nobody opened for more than 90 days is deleted.',
  // 91 is not 90, and still both say the same
  'REQ-CLN-002': 'A basket that was opened exactly 90 days ago is kept; it goes from day 91 on.',
}
type Ref = keyof typeof RULES
const TEXT = (rules: Record<Ref, string> = RULES) => `# Clean-up\n\n## Requirements\n\n${Object.entries(rules).map(([ref, text]) => `- ${ref}: ${text}`).join('\n')}\n`
/** The constant with the comment above it, as the rules were read from it. */
const LINES = `/** Baskets that nobody opened for this long are deleted. */\nconst KEEP_DAYS = 90`

interface World extends Scene {
  feature: string
}
/** The job says 90, and a feature has two rules that an agent read from it. `lines`: what each rests on; null: on nothing. */
async function world(o: { host?: Host; lines?: Partial<Record<Ref, string | null>>; state?: string } = {}): Promise<World> {
  const s = await scene({ host: o.host ?? 'github' })
  const commit = await push(s, { [s.file]: CODE(90) })
  const feature = ok(await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/documents`, { kind: 'feature', name: 'clean-up', title: 'Clean-up' }), 201).id as string
  await write(feature, TEXT())
  // syncs the rules
  expect((await app.call(P.viewer, 'GET', `${org()}/documents/${feature}/rules`)).body.items).toHaveLength(2)
  const at = new Date(w.clock.now)
  const repository = (await w.t.admin<{ name: string }[]>`select r.full_name as name from spec_project_repositories c join repositories r on r.id = c.git_repository_id where c.id = ${s.at}`)[0]!.name
  for (const [ref, text] of Object.entries(RULES) as Array<[Ref, string]>) {
    const lines = o.lines?.[ref] === undefined ? LINES : o.lines[ref]
    if (lines === null) continue
    const source = Bun.randomUUIDv7()
    const from = CODE(90).split('\n').indexOf(lines.split('\n')[0]!) + 1
    await w.t.admin`
      insert into requirement_sources (id, org_id, project_id, document_id, anchor, anchor_text, kind, wording_key, source, created_at, activated_at)
      values (${source}, ${A}, ${s.projectId}, ${feature}, ${ref}, ${text}, 'code', ${wordingKey(text)}, 'agent', ${at}, ${at})`
    await w.t.admin`
      insert into requirement_source_code (source_id, org_id, project_id, repository, repository_id, path, line_from, line_to, commit_sha, lines, state, checked_at, changed_at)
      values (${source}, ${A}, ${s.projectId}, ${repository}, ${s.at}, ${s.file}, ${from}, ${from + lines.split('\n').length - 1}, ${commit}, ${lines}, ${o.state ?? 'checked'}, ${at}, ${o.state ? at : null})`
  }
  return { ...s, commit, feature }
}
const first = (s: World) => ({ documentId: s.feature, anchor: 'REQ-CLN-001', value: '90 days' })
const second = (s: World) => ({ documentId: s.feature, anchor: 'REQ-CLN-002', value: 'from day 91' })
type Found = Parameters<typeof record>[2]
const found = (s: World, commit: string, value: string | null, o: Partial<Found> = {}): Found => ({ question: 'After how many days is a basket deleted?', passages: [first(s), second(s)], code: [code(s, { commit, value })], ...o })
/** The change, and the check that finds it. */
async function changed(s: World, days = 60, o: Partial<Found> = {}): Promise<string> {
  const commit = await push(s, { [s.file]: CODE(days) })
  expect(await record(s, byAutomation(s, { commit }), found(s, commit, `${days} days`, o))).toMatchObject([{ is: 'new', number: 1 }])
  expect((await one(s)).state).toBe('open')
  return commit
}
const stateOf = async (s: World) => (await one(s)).state

for (const host of ['github', 'gitlab'] as const)
  test(`${host}: the change is taken back, and what was found after it is gone, although 91 is not 90`, async () => {
    const s = await world({ host })
    // the design has no code of its own: it says what one of the rules says
    await changed(s, 60, { passages: [first(s), second(s), design(s)] })
    const back = await push(s, { [s.file]: CODE(90) })
    expect(await one(s)).toMatchObject({ state: 'gone', ended: { why: 'agree', commit: back } })
  })

test('in two steps, on other lines and in a file with another name: it is still what the rules were read from', async () => {
  const s = await world()
  await changed(s)
  await push(s, { [s.file]: CODE(45, 3) })
  expect(await stateOf(s)).toBe('open')
  const to = `${s.dir}/baskets/clear.ts`
  await push(s, { [s.file]: null, [to]: CODE(90, 7) })
  expect(await one(s)).toMatchObject({ state: 'gone', ended: { why: 'agree' } })
})

test('found in a pull request that was merged, then taken back', async () => {
  const s = await world()
  const commit = await push(s, { [s.file]: CODE(60) })
  expect(await record(s, byPullRequest(s, { commit }), found(s, commit, '60 days'))).toMatchObject([{ is: 'new' }])
  await push(s, { [s.file]: CODE(90) })
  expect(await stateOf(s)).toBe('gone')
})

describe('it waits for a person', () => {
  test('while the code says something else again', async () => {
    const s = await world()
    await changed(s)
    await push(s, { [s.file]: CODE(91) })
    expect(await stateOf(s)).toBe('open')
    // 9 stands in 90, and is not it
    await push(s, { [s.file]: CODE(9) })
    expect(await stateOf(s)).toBe('open')
  })

  test('when it was found while the code said what it says now: then the rule was never right', async () => {
    const s = await world()
    expect(await record(s, byAutomation(s), found(s, s.commit, null))).toMatchObject([{ is: 'new' }])
    const commit = await push(s, { [s.file]: CODE(60) })
    expect(await record(s, byAutomation(s, { commit }), found(s, commit, '60 days'))).toMatchObject([{ is: 'known' }])
    await push(s, { [s.file]: CODE(90) })
    expect(await stateOf(s)).toBe('open')
  })

  test('when a rule got other words since: its lines are not named for these', async () => {
    const s = await world()
    await changed(s)
    await write(s.feature, TEXT({ ...RULES, 'REQ-CLN-002': 'A basket that was opened exactly 60 days ago is kept; it goes from day 61 on.' }))
    await push(s, { [s.file]: CODE(90) })
    expect(await stateOf(s)).toBe('open')
  })

  test('when a rule gets other words in the same moment', async () => {
    const s = await world()
    await changed(s)
    commit(s.host, { [s.file]: CODE(90) })
    let isWritten = false
    const db = Object.assign(Object.create(w.t.db) as typeof w.t.db, {
      withOrg: async (orgId: string, work: (tx: OrgTx) => Promise<unknown>, o?: { name?: string }) => {
        const out = await w.t.db.withOrg(orgId, work, o)
        // the lines of its rules were just looked up
        if (o?.name === 'drift.differences.read_from') {
          await write(s.feature, TEXT({ ...RULES, 'REQ-CLN-002': 'A basket that was opened exactly 60 days ago is kept; it goes from day 61 on.' }))
          isWritten = true
        }
        return out
      },
    })
    await followCodeOfDifferences({ ...env, db }, A, { projectId: s.projectId, repositoryId: git[s.host] })
    expect([isWritten, await stateOf(s)]).toEqual([true, 'open'])
  })

  test('when another side says something else, or nothing that can be compared', async () => {
    const s = await world()
    await changed(s, 60, { passages: [first(s), second(s), design(s, { value: 'three months' })] })
    await push(s, { [s.file]: CODE(90) })
    expect(await stateOf(s)).toBe('open')
  })

  test('when one of its rules rests on no code, or on lines that turned out wrong', async () => {
    const s = await world({ lines: { 'REQ-CLN-002': null } })
    await changed(s)
    await push(s, { [s.file]: CODE(90) })
    expect(await stateOf(s)).toBe('open')

    const other = await world({ state: 'wrong' })
    await changed(other)
    await push(other, { [other.file]: CODE(90) })
    expect(await stateOf(other)).toBe('open')
  })

  test('when the rules were read from other lines of the file, or the difference is about another file too', async () => {
    const s = await world({ lines: { 'REQ-CLN-001': 'const DAY_MS = 24 * 60 * 60 * 1000', 'REQ-CLN-002': 'const DAY_MS = 24 * 60 * 60 * 1000' } })
    await changed(s)
    await push(s, { [s.file]: CODE(90) })
    expect(await stateOf(s)).toBe('open')

    const two = await world()
    const letters = `${two.dir}/letters.ts`
    await push(two, { [letters]: 'export const LETTER_DAYS = 60\n' })
    const commit = await push(two, { [two.file]: CODE(60) })
    const both = found(two, commit, '60 days', { code: [code(two, { commit }), { repositoryId: code(two, { commit }).repositoryId, commit, path: letters, lineFrom: 1, code: 'export const LETTER_DAYS = 60', value: '60 days' }] })
    expect(await record(two, byAutomation(two, { commit }), both)).toMatchObject([{ is: 'new' }])
    await push(two, { [two.file]: CODE(90) })
    expect(await stateOf(two)).toBe('open')
    // the other file changed as well, but nobody read a rule from it
    await push(two, { [letters]: 'export const LETTER_DAYS = 75\n', [two.file]: `\n${CODE(90)}` })
    expect(await stateOf(two)).toBe('open')
  })

  test('when a person found it, for nobody knows at which commit', async () => {
    const s = await world()
    const commit = await push(s, { [s.file]: CODE(60) })
    expect(await record(s, { by: 'person', key: 'one', userId: P.editor.userId }, found(s, commit, '60 days'))).toMatchObject([{ is: 'new' }])
    await push(s, { [s.file]: CODE(90) })
    expect(await stateOf(s)).toBe('open')
  })
})

test('"The code is wrong": whoever repairs it by taking the change back ends it, the answer stays to be read, and the bug hears of it', async () => {
  const s = await world()
  await changed(s)
  const decided = ok(await decide(s, P.editor, { answer: 'code_wrong', reason: 'The contract says 90.' }))
  await push(s, { [s.file]: CODE(90) })
  expect(await one(s)).toMatchObject({ state: 'gone', decision: { reason: 'The contract says 90.' }, item: { key: decided.item.key } })
  await follows()
  const comments = (await app.call(P.viewer, 'GET', `${org()}/work-items/${decided.item.key}/comments`)).body.items as Array<{ body: string }>
  expect(comments.at(-1)!.body).toContain('has ended: the code and the documents say the same now')
})

test('"Not a difference" stays, and one that ended is found again when the code changes once more', async () => {
  const s = await world()
  await changed(s)
  ok(await decide(s, P.editor, { answer: 'not_a_difference', reason: 'A try.' }))
  await push(s, { [s.file]: CODE(90) })
  expect(await stateOf(s)).toBe('not_a_difference')

  const t = await world()
  await changed(t)
  await push(t, { [t.file]: CODE(90) })
  expect(await stateOf(t)).toBe('gone')
  const commit = await push(t, { [t.file]: CODE(30) })
  expect(await record(t, byAutomation(t, { commit }), found(t, commit, '30 days'))).toMatchObject([{ is: 'opened_again', number: 1 }])
  expect(await stateOf(t)).toBe('open')
  await push(t, { [t.file]: CODE(90) })
  expect(await stateOf(t)).toBe('gone')
  // a person opens it: nothing ends it until the code changes
  ok(await reopen(t, P.editor))
  await push(t, { [`${t.dir}/other.ts`]: `export const head = '${headOf('github')}'\n` })
  expect(await stateOf(t)).toBe('open')
})
