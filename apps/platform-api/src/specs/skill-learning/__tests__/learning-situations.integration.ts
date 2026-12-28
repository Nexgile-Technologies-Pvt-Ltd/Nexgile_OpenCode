/**
 * LRN-4: six projects as a night finds them, four with something to learn and two without (docs/specs/skills.md#better-skills), with the
 * agent played by a script: what the server hands out, takes and refuses is measured, not how well a model judges. Then the kill switch,
 * and what a person's own export and the organisation's say of proposals.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { changeFlag } from '../../../flags/store.ts'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import type { ExportPartContext } from '../../../privacy/index.ts'
import { skillProposalsPart } from '../privacy.ts'
import { FOLLOW_UP, learningWorld, NOTE, ok, PRIVATE, textOf, type LearningWorld, type Project } from './learning-world.ts'

let x: LearningWorld

beforeAll(async () => {
  x = await learningWorld('learn6')
}, 120_000)
afterAll(async () => x?.close([FOLLOW_UP, PRIVATE]), 60_000)

interface Situation {
  what: string
  seed(p: Project): Promise<unknown>
  /** What the script looks for in the words it is given, and proposes; nothing: it has nothing to say. */
  learns?: { words: string; saw: string; change(p: Project): Promise<Record<string, unknown>>; name: string }
}

const situations: Situation[] = [
  {
    what: 'the same follow-up question in most shared chats',
    seed: (p) => x.elevenChats(p),
    learns: { words: FOLLOW_UP, saw: NOTE.saw, change: (p) => x.addsALine(p), name: 'Review requirements' },
  },
  {
    what: 'findings that people keep calling not a problem, for the same reason',
    async seed(p) {
      const documentId = (await x.skillOf(p, 'review-design')).id
      for (const [i, by] of [x.P.editor, x.P.mia, x.P.admin, x.P.editor].entries()) await x.place.thread(p, { by, days: 2 + i, documentId, body: `Is it meant that sessions end after ${i + 10} minutes?`, notAProblem: true, why: 'The end of idle sessions was decided by security.' })
    },
    learns: { words: 'decided by security', saw: 'People said again and again that the end of idle sessions was decided.', change: (p) => x.addsALine(p, 'Do not ask whether the end of idle sessions is meant: security decided it.', 'review-design'), name: 'Review design' },
  },
  {
    what: 'suggestions with the same word, rejected each time',
    async seed(p) {
      const documentId = (await x.skillOf(p, 'review-design')).id
      for (const [i, by] of [x.P.editor, x.P.mia, x.P.admin].entries()) await x.place.suggestion(p, { by, days: 3 + i, documentId, before: `The system may lock account ${i}.`, after: `The system should lock account ${i}.`, why: 'We write SHALL.' })
    },
    learns: { words: 'We write SHALL', saw: 'People rejected suggestions that weaken a criterion.', change: (p) => x.addsALine(p, 'Write each criterion with SHALL.'), name: 'Review requirements' },
  },
  {
    what: 'one person who asks for the same summary each morning',
    async seed(p) {
      for (let i = 0; i < 4; i++) await x.place.shared(p, { by: x.P.mia, days: 1 + i, said: [`Which work items changed since yesterday? (${i})`] })
    },
    learns: {
      words: 'changed since yesterday',
      saw: 'One person asks each morning what changed since the day before.',
      change: async () => ({ kind: 'new_automation', newAutomation: { name: 'Morning summary', instructions: 'List the work items that changed since yesterday.', cron: '0 9 * * 1-5', timezone: 'Europe/Berlin' } }),
      name: 'Morning summary',
    },
  },
  {
    what: 'the same question in chats that nobody shared',
    async seed(p) {
      for (const [i, by] of [x.P.editor, x.P.mia, x.P.admin, x.P.editor].entries()) await x.place.privateChat(p, { by, days: 1 + i, said: [PRIVATE, FOLLOW_UP] })
    },
  },
  {
    what: 'shared chats that have nothing in common',
    async seed(p) {
      for (const [i, said] of ['Which documents name the refund?', 'Write a test for the import.', 'Who decided on the currency?', 'Translate the heading.'].entries()) await x.place.shared(p, { by: i % 2 ? x.P.mia : x.P.editor, days: 1 + i, said: [said] })
    },
  },
]

describe('six situations', () => {
  const results: string[] = []

  for (const s of situations) {
    test(`${s.what}: ${s.learns ? 'one proposal, for the right thing' : 'nothing is proposed'}`, async () => {
      const p = await x.project()
      await s.seed(p)
      const automationId = await x.improve(p)
      const skills = async () => (await x.w.t.admin`select id, markdown, revision::text as revision from spec_documents where project_id = ${p.id} and kind = 'skill' order by id`) as unknown[]
      const before = await skills()
      if (s.learns) {
        const { places, second, turn } = await x.proposing(await x.start(automationId), s.learns.words, { saw: s.learns.saw })
        ok(await x.propose(turn, { ...(await s.learns.change(p)), saw: s.learns.saw, places }))
        await x.runs.end(second)
      } else {
        const started = await x.start(automationId).catch((err: Error) => err)
        if (!(started instanceof Error)) {
          // an agent that finds nothing notes nothing: there is no second answer
          const read = await x.readAll(started.turn)
          expect(read).not.toContain(PRIVATE)
          await x.runs.end(started)
          expect((await x.runOf(started.runId)).status).toBe('succeeded')
        }
      }
      const { items } = await x.listed(p)
      expect(items.map((i) => i.name)).toEqual(s.learns ? [s.learns.name] : [])
      expect(await skills()).toEqual(before)
      results.push(`${s.what}: ${items.length} proposals`)
    })
  }

  test('four proposals, and none for the other two', () => {
    expect(results.map((r) => Number(/(\d) proposals$/.exec(r)![1]))).toEqual([1, 1, 1, 1, 0, 0])
  })
})

describe('the kill switch', () => {
  const set = async (on: boolean) => {
    await changeFlag(x.w.t.db, 'specs.skill_learning', () => ({ enabled: true, ...(on ? {} : { denyOrgs: [x.A] }) }), { audit: x.w.deps.auditSink, operator: 'ops@nexgile.test', reason: `LRN-4 test: ${on ? 'on' : 'off'}` })
    await x.w.deps.flags.refresh()
  }

  test('while it is off nothing is listed, added or read; what waits is still there, and people go on deciding', async () => {
    const p = await x.project()
    await x.elevenChats(p)
    const automationId = await x.improve(p)
    const { places, second, turn } = await x.proposing(await x.start(automationId))
    ok(await x.propose(turn, { ...(await x.addsALine(p)), places }))
    await x.runs.end(second)
    const url = `${x.org}/spec-projects/${p.id}/recommended-automations`
    const offered = async () => ((await x.w.call(x.P.admin, 'GET', url)).body.items as Array<{ id: string }>).map((e) => e.id)
    expect(await offered()).toContain('improve-skills')
    const reads = await x.reads(automationId)
    await set(false)
    try {
      expect(await offered()).not.toContain('improve-skills')
      expect((await x.w.call(x.P.admin, 'POST', `${url}/improve-skills/add`, {})).status).toBe(404)
      expect(await x.skipped(automationId)).not.toBe('it started')
      const [last] = (await x.w.t.admin`select id from automation_runs where automation_id = ${automationId} order by created_at desc, id desc limit 1`) as Array<{ id: string }>
      expect(await x.runOf(last!.id)).toMatchObject({ status: 'skipped', reason: 'feature_disabled' })
      expect(await x.reads(automationId)).toEqual(reads)
      const [waits] = (await x.listed(p)).items
      expect((await x.reject(p, waits!.id, { reason: 'We say it elsewhere.' })).status).toBe(200)
    } finally {
      await set(true)
    }
    expect(await offered()).toContain('improve-skills')
  })
})

describe('the exports', () => {
  test("a person's own export has what they decided, with their reason, and nothing of what others decided", async () => {
    const p = await x.project()
    await x.elevenChats(p)
    const automationId = await x.improve(p)
    const { places, second, turn } = await x.proposing(await x.start(automationId))
    ok(await x.propose(turn, { ...(await x.addsALine(p)), places }))
    ok(await x.propose(turn, { ...(await x.addsALine(p, 'Name the person who answers for each number.')), saw: 'People asked who answers for a number.', places }))
    await x.runs.end(second)
    const [one, two] = (await x.listed(p)).items
    expect((await x.w.call(x.P.commenter, 'POST', `${x.org}/spec-projects/${p.id}/skill-proposals/${one!.id}/recommend`, { recommend: true })).status).toBe(200)
    expect((await x.reject(p, one!.id, { reason: 'Our checklist says it.' }, x.P.mia)).status).toBe(200)
    expect((await x.reject(p, two!.id, {}, x.P.editor)).status).toBe(200)

    const exportOf = async (who: Person) => {
      const files: Record<string, unknown> = {}
      const counts: Record<string, number> = {}
      const ctx = { db: x.w.t.db, userId: who.userId, archive: { addRedactedJson: (name: string, body: unknown) => void (files[name] = body) }, count: (what: string, n: number) => void (counts[what] = n) }
      await skillProposalsPart(ctx as unknown as ExportPartContext)
      return [files, counts]
    }
    expect(await exportOf(x.P.mia)).toEqual([
      {
        'skill-proposals.json': [{ orgId: x.A, projectId: p.id, kind: 'change_skill', name: 'Review requirements', state: 'rejected', reason: 'Our checklist says it.', decidedAt: expect.any(String) }],
        'skill-proposals-recommended.json': [],
      },
      { skill_proposals: 1, skill_proposal_recommendations: 0 },
    ])
    // LRN-5: who recommended one finds that in theirs
    expect(await exportOf(x.P.commenter)).toEqual([
      { 'skill-proposals.json': [], 'skill-proposals-recommended.json': [{ orgId: x.A, projectId: p.id, proposalId: one!.id, at: expect.any(String) }] },
      { skill_proposals: 0, skill_proposal_recommendations: 1 },
    ])
  })
})

test('what is read is of this project alone', async () => {
  const [mine, other] = [await x.project(), await x.project()]
  for (const p of [mine, other]) for (let i = 0; i < 3; i++) await x.place.shared(p, { by: i % 2 ? x.P.mia : x.P.editor, days: 1 + i, said: [`About ${p === mine ? 'refunds' : 'salaries'} ${i}`] })
  const run = await x.start(await x.improve(mine))
  const text = textOf(await x.call(run.turn, 'read_learning_places'))
  expect([text.includes('About refunds'), text.includes('About salaries')]).toEqual([true, false])
  await x.runs.end(run)
})

test('nothing is read of a document that rests on restricted sources, also when it got its mark after the run began', async () => {
  const p = await x.project()
  const [open, marked, late] = [await x.skillOf(p, 'review-design'), await x.skillOf(p, 'draft-test-cases'), await x.skillOf(p, 'review-requirements')].map((d) => d.id) as [string, string, string]
  const mark = (documentId: string) => x.w.t.admin`insert into document_restricted_sources (id, org_id, document_id, closed) values (gen_random_uuid(), ${x.A}, ${documentId}, true)`
  for (const [documentId, name] of [[open, 'open'], [marked, 'marked'], [late, 'late']] as const) {
    await x.place.suggestion(p, { by: x.P.mia, days: 2, documentId, before: `Before ${name}.`, after: `The words of the ${name} suggestion.`, why: `Rejected in ${name}.` })
    await x.place.thread(p, { by: x.P.editor, days: 3, documentId, body: `The ${name} finding.`, notAProblem: true, why: `Decided in ${name}.` })
    await x.place.thread(p, { by: x.P.editor, days: 4, documentId, body: `The ${name} comment.` })
  }
  await mark(marked)
  const automationId = await x.improve(p)
  const run = await x.start(automationId)
  await mark(late)
  const text = textOf(await x.call(run.turn, 'read_learning_places'))
  for (const words of ['The words of the open suggestion', 'Rejected in open', 'The open finding', 'Decided in open', 'The open comment']) expect(text).toContain(words)
  for (const words of ['words of the marked', 'in marked', 'The marked', 'words of the late', 'in late', 'The late']) expect(text).not.toContain(words)
  expect(text.match(/is not there any more/g)).toHaveLength(3)
  await x.runs.end(run)
  // two of each kind are counted: the one of the marked document is no number either
  const [read] = await x.reads(automationId)
  expect(read!.counts).toMatchObject({ suggestion: { found: 2, read: 2 }, finding: { found: 2, read: 2 }, rating: { found: 2, read: 2 } })
})
