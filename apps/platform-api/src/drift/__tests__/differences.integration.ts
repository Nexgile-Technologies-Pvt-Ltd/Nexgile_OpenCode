/**
 * DFT-1 on PostgreSQL, OPS-01's fake GitHub and PLT-06's fake GitLab with real repositories: what checks and people find is
 * written down as differences (record.ts), pushes and changes of documents are followed (follow-code.ts, follow-text.ts),
 * people answer through the routes, and are told once (tell.ts).
 *
 * - Never twice: twelve ways to find the same difference again are one record with their findings, two checks at one moment
 *   too; six that only look alike stay apart.
 * - The states: each way there and back, by a person, a push, a text or a check, each with its audit row.
 * - A pull request before its merge, after it, and closed without one.
 * - Readers: the other organisation, somebody who may not open the repository, the roles.
 * - What goes away: a document, a repository, a branch, a passage, a constant.
 * - Two people at once, the same request twice, input that is empty, wrong or too large, a host that fails, secrets.
 * - A project with 1,000 differences: how long the list takes.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { join } from 'node:path'
import { DIFFERENCE_LIMITS, DifferenceOverview } from '@nexgile/platform-client'
import { addMember, type Person } from '../../../test/helpers/two-orgs.ts'
import { switchOff } from '../../../test/helpers/switched-off.ts'
import { RetryJobAt } from '../../jobs/registry.ts'
import type { ExportPartContext } from '../../privacy/index.ts'
import { putMember } from '../../specs/store.ts'
import { endDifferences, settlePullRequest, type FoundBy, type FoundDifference } from '../differences/index.ts'
import { differencesPart } from '../differences/privacy.ts'
import { DIFFERENCES_PUSH_JOB } from '../differences/queue.ts'
import {
  A,
  actor,
  app,
  audited,
  basket,
  byAutomation,
  byPullRequest,
  code,
  CODE,
  commit,
  counts,
  decide,
  deps,
  DESIGN,
  design,
  env,
  failure,
  follow,
  gh,
  git,
  GITHUB,
  GITLAB,
  gitlab,
  handOver,
  headOf,
  list,
  log,
  n,
  nextTest,
  off,
  on,
  one,
  org,
  P,
  path,
  pr,
  push,
  pushEvent,
  record,
  reopen,
  repo,
  requirement,
  REQUIREMENTS,
  run,
  scene,
  type Scene,
  sctx,
  startWorld,
  steps,
  stopWorld,
  told,
  toldNow,
  w,
  withBasket,
  write,
} from './differences-world.ts'

setDefaultTimeout(90_000)

beforeAll(() => startWorld('differ'), 120_000)
afterAll(stopWorld, 60_000)
beforeEach(nextTest)

// ── the normal way ──────────────────────────────────────────────────────────

describe.each(['github', 'gitlab'] as const)('from a merge to the end on %s', (host) => {
  test('found by the check of a pull request, listed, decided, gone with the push that repairs it, and open again when it comes back', async () => {
    const s = await withBasket({ host })
    const d = await one(s)
    expect(d).toMatchObject({
      number: 1,
      question: 'How long is a basket kept?',
      state: 'open',
      waits: true,
      waitsForMe: false,
      beforeMerge: false,
      since: new Date(w.clock.now - 60_000).toISOString(),
      pullRequest: { number: 214, title: 'Smaller basket table', author: 'mia-member', mergedAt: expect.any(String), url: expect.stringContaining('214') },
      responsible: { userId: P.owner.userId, why: 'drift_settings' },
      opinion: { side: 'text', reason: 'The pull request says that baskets take too much space.' },
      asked: null,
      decision: null,
      ended: null,
      item: null,
      findings: [{ by: 'pull_request', pullRequest: 214, commit: s.commit }],
      may: { codeWrong: false, textWrong: false, notADifference: false, mustStay: false, ask: false, handOver: false, reopen: false, again: false, takeTests: false },
      version: 1,
    })
    expect(d.places).toMatchObject([
      { kind: 'requirement', readable: true, says: 'The shop SHALL keep a saved basket for 90 days.', value: '90 days', gone: false, anchor: '2.2', document: { id: s.requirements, specSlug: expect.any(String) }, code: null },
      { kind: 'design', readable: true, says: 'It deletes baskets that nobody opened for 90 days.', value: '90 days', heading: 'Clean-up of baskets', document: { id: s.design }, code: null },
      { kind: 'code', readable: true, says: 'const KEEP_DAYS = 60', value: '60 days', gone: false, by: { userId: null, name: 'mia-member' }, code: { repository: host === 'github' ? GITHUB : GITLAB, provider: host, path: s.file, lineFrom: 6, lineTo: 6, commit: s.commit, url: expect.stringContaining('clear-baskets.ts') } },
    ])
    expect(await list(s, '')).toEqual([d])
    expect(await counts(s, P.owner)).toEqual({ mine: 1, waiting: 1, decided: 0, gone: 0, documents: [s.requirements, s.design].sort().map((documentId) => ({ documentId, waiting: 1 })) })
    expect(await counts(s)).toMatchObject({ mine: 0, waiting: 1 })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])

    const decided = await decide(s, P.editor, { answer: 'code_wrong', reason: 'The requirement was agreed.', version: d.version })
    expect(decided.status).toBe(200)
    expect(decided.body).toMatchObject({ state: 'code_wrong', waits: false, decision: { by: { userId: P.editor.userId }, reason: 'The requirement was agreed.' }, may: { codeWrong: false, reopen: true, handOver: true } })
    expect(await list(s, '')).toEqual([])
    expect(await list(s, 'state=decided')).toHaveLength(1)

    // the lines above it move first
    const moved = await push(s, { [s.file]: CODE(60, 3) })
    expect((await one(s)).places[2]).toMatchObject({ code: { commit: moved, lineFrom: 9, lineTo: 9 }, value: '60 days' })
    const repaired = await push(s, { [s.file]: CODE(90, 3) })
    const gone = await one(s)
    expect(gone).toMatchObject({ state: 'gone', waits: false, ended: { why: 'agree', commit: repaired, commitUrl: expect.stringContaining(repaired), document: null, sameAs: null }, decision: { by: { userId: P.editor.userId } } })
    expect(gone.places[2]).toMatchObject({ says: 'const KEEP_DAYS = 90', value: '90 days' })
    expect(await counts(s)).toEqual({ mine: 0, waiting: 0, decided: 0, gone: 1, documents: [] })
    expect(await told()).toEqual([])

    await push(s, { [s.file]: CODE(60, 3) })
    const again = await one(s)
    expect(again).toMatchObject({ state: 'open', waits: true, ended: null, decision: null, number: 1 })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
    expect(await audited(s)).toEqual([
      { action: 'found', actor: null, details: expect.objectContaining({ project_id: s.projectId, difference_id: d.id, number: 1, found_by: 'pull_request', before_merge: false }) },
      { action: 'decided', actor: P.editor.userId, details: expect.objectContaining({ was: 'open', answer: 'code_wrong' }) },
      { action: 'gone', actor: null, details: expect.objectContaining({ was: 'code_wrong', why: 'agree', commit: repaired }) },
      { action: 'reopened', actor: null, details: expect.objectContaining({ was: 'gone', by: 'code' }) },
    ])
  })
})

// ── never twice ─────────────────────────────────────────────────────────────

describe('never twice', () => {
  /** Each finds the basket again, in another way: what it finds, after what was done. */
  const AGAIN: Record<string, (s: Scene) => Promise<{ by: FoundBy; found: FoundDifference }>> = {
    'the automation after the check of the pull request': async (s) => ({ by: byAutomation(s), found: basket(s) }),
    'another pull request that touches the file': async (s) => ({ by: byPullRequest(s, { number: 215 }), found: basket(s) }),
    'other words for the question': async (s) => ({ by: byAutomation(s), found: basket(s, { question: 'After how many days is a saved basket deleted?' }) }),
    'moved lines at a new commit': async (s) => {
      const at = commit(s.host, { [s.file]: CODE(60, 12) })
      return { by: byAutomation(s, { commit: at }), found: basket(s, { code: [code(s, { commit: at })] }) }
    },
    'a renamed file': async (s) => {
      const path = `${s.dir}/delete-baskets.ts`
      const at = commit(s.host, { [s.file]: null, [path]: CODE() })
      return { by: byAutomation(s, { commit: at }), found: basket(s, { code: [code(s, { commit: at, path })] }) }
    },
    'a renamed constant': async (s) => {
      const at = commit(s.host, { [s.file]: CODE(60, 0, 'BASKET_DAYS') })
      return { by: byAutomation(s, { commit: at }), found: basket(s, { code: [code(s, { commit: at, name: 'BASKET_DAYS' })] }) }
    },
    'only the requirement and the code': async (s) => ({ by: byAutomation(s), found: basket(s, { passages: [requirement(s)] }) }),
    'only the design and the code': async (s) => ({ by: byAutomation(s), found: basket(s, { passages: [design(s)] }) }),
    'more lines of the code around it': async (s) => ({ by: byAutomation(s), found: basket(s, { code: [code(s, { lineFrom: 4, code: CODE().split('\n').slice(3, 9).join('\n') })] }) }),
    'the places written in another way, without a value': async (s) => ({ by: byAutomation(s), found: basket(s, { passages: [requirement(s, 'criterion 2.2.', { value: null }), design(s, { anchor: '#clean-up-of-baskets', value: null, says: undefined })], code: [code(s, { value: null })] }) }),
    'another value in the code by now': async (s) => {
      const at = commit(s.host, { [s.file]: CODE(45) })
      return { by: byAutomation(s, { commit: at }), found: basket(s, { code: [code(s, { commit: at, value: '45 days' })] }) }
    },
    'a requirement that got another number meanwhile': async (s) => {
      await write(s.requirements, REQUIREMENTS().replace('2.1 WHEN', '2.1 The shop SHALL show the basket.\n2.2 WHEN').replace('2.3 The', '2.4 The').replace('2.2 The shop', '2.3 The shop'))
      return { by: byAutomation(s), found: basket(s, { passages: [requirement(s, '2.3')] }) }
    },
  }

  test('there are twelve ways', () => expect(Object.keys(AGAIN)).toHaveLength(12))

  test.each(Object.keys(AGAIN))('%s: one record with two findings', async (name) => {
    const s = await withBasket()
    const { by, found } = await AGAIN[name]!(s)
    w.clock.now += 1000
    expect(await record(s, by, found)).toEqual([{ is: 'known', id: expect.any(String), number: 1 }])
    const all = await list(s)
    expect(all.map((d) => [d.number, d.state, d.findings.length])).toEqual([[1, 'open', 2]])
    // its places are those that are known now, none of them twice
    const code = all[0]!.places.filter((p) => p.kind === 'code')
    expect(code).toHaveLength(1)
    expect(code[0]!.code).toMatchObject({ commit: found.code[0]!.commit, path: found.code[0]!.path })
    expect(all[0]!.places.length).toBeLessThanOrEqual(3)
    expect(await steps(s)).toEqual(['found'])
    // nobody hears of it a second time
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
  })

  /** Each only looks like the basket. */
  const ALIKE: Record<string, (s: Scene) => Promise<FoundDifference>> = {
    'the same name in another file, while the first still has it': async (s) => {
      const path = `${s.dir}/clear-wishes.ts`
      const at = commit(s.host, { [path]: CODE() })
      return basket(s, { passages: [requirement(s)], code: [code(s, { commit: at, path })] })
    },
    'the same constant against another criterion': async (s) => basket(s, { question: 'When is a shopper signed out?', passages: [requirement(s, '1.1', { value: '30 minutes' })] }),
    'another constant of the same file under the same criterion': async (s) => {
      const at = commit(s.host, { [s.file]: `${CODE()}const REMIND_DAYS = 14\n` })
      return basket(s, { question: 'When is a shopper reminded of the basket?', passages: [requirement(s)], code: [code(s, { commit: at, name: 'REMIND_DAYS', value: '14 days' })] })
    },
    'two documents that differ, without any code': async (s) => basket(s, { passages: [requirement(s), design(s, { value: '80 days', says: 'It deletes baskets that nobody opened for 90 days.' })], code: [] }),
    'the same name in another repository': async (s) => {
      expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: git.gitlab })).status).toBe(201)
      const at = commit('gitlab', { [s.file]: CODE() })
      return basket(s, { code: [{ ...code({ ...s, host: 'gitlab' }, { commit: at }) }] })
    },
    'the code alone, with nothing written about it': async (s) => basket(s, { passages: [] }),
  }

  test('there are six that look alike', () => expect(Object.keys(ALIKE)).toHaveLength(6))

  test.each(Object.keys(ALIKE))('%s: two records', async (name) => {
    const s = await withBasket()
    const found = await ALIKE[name]!(s)
    expect(await record(s, byAutomation(s, { commit: found.code[0]?.commit ?? s.commit }), found)).toEqual([{ is: 'new', id: expect.any(String), number: 2 }])
    expect((await list(s)).map((d) => [d.number, d.findings.length])).toEqual([[2, 1], [1, 1]])
  })

  describe('two documents that differ, and the code that says a third thing (SWI-1)', () => {
    /** The requirement says 90 days, the design 14 and the code 60. */
    async function threeSides(): Promise<{ s: Scene; texts: (o?: Partial<FoundDifference>) => FoundDifference; all: (o?: Partial<FoundDifference>) => FoundDifference }> {
      const s = await scene()
      await write(s.design, DESIGN('14 days'))
      const passages = [requirement(s), design(s, { value: '14 days', says: 'It deletes baskets that nobody opened for 14 days.' })]
      return { s, texts: (o = {}) => basket(s, { passages, code: [], ...o }), all: (o = {}) => basket(s, { passages, question: 'After how many days is a basket gone?', ...o }) }
    }
    const kinds = async (s: Scene, number = 1) => (await one(s, number)).places.map((p) => p.kind)

    test('the question of the two documents gets the code as its third side: nobody answers it twice, and nobody hears of it a second time', async () => {
      const { s, texts, all } = await threeSides()
      expect(await record(s, byAutomation(s), texts())).toMatchObject([{ is: 'new', number: 1 }])
      expect((await told()).length).toBe(1)
      expect(await record(s, byAutomation(s), all())).toMatchObject([{ is: 'known', number: 1 }])
      expect((await list(s)).map((d) => [d.number, d.state, d.question, d.findings.length])).toEqual([[1, 'open', 'How long is a basket kept?', 2]])
      expect(await kinds(s)).toEqual(['requirement', 'design', 'code'])
      expect((await one(s)).places.map((p) => p.value)).toEqual(['90 days', '14 days', '60 days'])
      expect([await steps(s), await told()]).toEqual([['found'], []])
      // and the check that reads only the documents finds nothing new in them
      expect(await record(s, byAutomation(s), texts())).toMatchObject([{ is: 'known', number: 1 }])
      expect(await kinds(s)).toEqual(['requirement', 'design', 'code'])
    })

    test('after somebody said which side is right, the documents alone are no new question', async () => {
      const { s, texts, all } = await threeSides()
      expect(await record(s, byAutomation(s), all())).toMatchObject([{ is: 'new', number: 1 }])
      expect((await decide(s, P.editor, { answer: 'code_wrong', version: (await one(s)).version })).status).toBe(200)
      expect(await record(s, byAutomation(s), texts())).toMatchObject([{ is: 'known', number: 1 }])
      expect((await list(s)).map((d) => [d.number, d.state])).toEqual([[1, 'code_wrong']])
    })

    test('what was answered about the documents says nothing about the code: a question of its own', async () => {
      const { s, texts, all } = await threeSides()
      await record(s, byAutomation(s), texts())
      expect((await decide(s, P.editor, { answer: 'not_a_difference', reason: 'The design is about guests.', version: (await one(s)).version })).status).toBe(200)
      expect(await record(s, byAutomation(s), all())).toMatchObject([{ is: 'new', number: 2 }])
    })

    test('in a pull request the code is no side of the question on the default branch; its merge makes it one', async () => {
      const { s, texts, all } = await threeSides()
      await record(s, byAutomation(s), texts())
      expect(await record(s, byPullRequest(s, { merged: false }), all())).toMatchObject([{ is: 'new', number: 2 }])
      expect([(await one(s)).places.length, (await one(s, 2)).beforeMerge]).toEqual([2, true])
      expect(await settlePullRequest(env, A, s.projectId, { ...pr(s), mergedAt: new Date(w.clock.now) })).toMatchObject({ same: 1, counted: 0 })
      expect((await list(s)).filter((d) => d.state !== 'gone').map((d) => [d.number, d.places.length])).toEqual([[1, 3]])
    })
  })

  test('a check that read an older text: its places and values are those of the text of now', async () => {
    const s = await scene()
    await write(s.requirements, REQUIREMENTS('80 days').replace('2.1 WHEN', '2.1 The shop SHALL show the basket.\n2.2 WHEN').replace('2.3 The', '2.4 The').replace('2.2 The shop', '2.3 The shop'))
    const old = requirement(s, '2.2', { read: REQUIREMENTS() })
    await record(s, byAutomation(s), basket(s, { passages: [old] }))
    expect((await one(s)).places[0]).toMatchObject({ anchor: '2.3', value: '80 days', says: 'The shop SHALL keep a saved basket for 80 days.' })
    await write(s.requirements, REQUIREMENTS().replace(/2\.2 .*\n/, ''))
    expect(await record(s, byAutomation(s), basket(s, { passages: [old] }))).toEqual([{ is: 'refused', problem: 'place_not_found' }])
  })

  test('two checks at one moment: one record', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await scene()
      const said = await Promise.all([record(s, byPullRequest(s), basket(s)), record(s, byAutomation(s), basket(s)), record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))])
      expect(said.flat().map((r) => r.is).sort()).toEqual(['known', 'known', 'new'])
      expect((await list(s)).map((d) => [d.number, d.findings.length])).toEqual([[1, 3]])
    }
  })

  test('two checks at one moment that find other things in other documents: each its own number', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await scene()
      const at = commit(s.host, { [s.file]: 'const A_DAYS = 60\nconst B_DAYS = 60\n' })
      const said = await Promise.all([
        record(s, byPullRequest(s, { commit: at }), basket(s, { question: 'How long is A?', passages: [requirement(s)], code: [code(s, { commit: at, name: 'A_DAYS' })] })),
        record(s, byAutomation(s, { commit: at }), basket(s, { question: 'How long is B?', passages: [design(s)], code: [code(s, { commit: at, name: 'B_DAYS' })] })),
      ])
      expect(said.flat().map((r) => r.is)).toEqual(['new', 'new'])
      expect((await list(s)).map((d) => d.number).sort()).toEqual([1, 2])
    }
  })

  test('the same check twice, and one that names it twice: nothing changes', async () => {
    const s = await scene()
    const by = byPullRequest(s)
    expect((await record(s, by, basket(s), basket(s, { question: 'How long?' }))).map((r) => r.is)).toEqual(['new', 'known'])
    const first = await one(s)
    w.clock.now += 1000
    expect((await record(s, by, basket(s))).map((r) => r.is)).toEqual(['known'])
    expect(await one(s)).toEqual(first)
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
  })

  test('many of one merge: each its number, one message with how many', async () => {
    const s = await scene()
    const names = ['A_DAYS', 'B_DAYS', 'C_DAYS']
    const at = commit(s.host, { [s.file]: names.map((x) => `const ${x} = 60\n`).join('') })
    await record(s, byPullRequest(s, { commit: at }), ...names.map((name) => basket(s, { question: `How long is ${name[0]}?`, passages: [requirement(s)], code: [code(s, { commit: at, name })] })))
    expect((await list(s, 'limit=2')).map((d) => d.number)).toEqual([3, 2])
    const page = await app.call(P.viewer, 'GET', path(s, '?limit=2'))
    expect((await list(s, `limit=2&cursor=${page.body.nextCursor}`)).map((d) => d.number)).toEqual([1])
    expect(await told()).toEqual([{ who: 'owner', differences: 3, number: null }])

    // the next merge brings one more: the message has all that waits
    const next = commit(s.host, { [s.file]: [...names, 'D_DAYS'].map((x) => `const ${x} = 60\n`).join('') })
    await record(s, byPullRequest(s, { commit: next, number: 215 }), basket(s, { question: 'How long is D?', passages: [requirement(s)], code: [code(s, { commit: next, name: 'D_DAYS' })] }))
    expect(await told()).toEqual([{ who: 'owner', differences: 4, number: null }])
  })
})

// ── one mistake of the code, shown by several passages ──────────────────────

describe('the same lines against another passage that asks for the same', () => {
  /** What a check finds that read the third criterion and not the second. */
  const beside = (s: Scene, o: Partial<FoundDifference> = {}) => basket(s, { question: 'When is a saved basket deleted?', passages: [requirement(s, '2.3')], ...o })
  /** Number 1: the second criterion and the constant. */
  const known = async () => {
    const s = await scene()
    expect(await record(s, byPullRequest(s), basket(s, { passages: [requirement(s)] }))).toEqual([{ is: 'new', id: expect.any(String), number: 1 }])
    return s
  }
  const placesNow = async (s: Scene, number = 1) => (await one(s, number)).places.map((p) => p.anchor ?? p.code!.path)

  test('is a place more of the one that waits: one question, and nobody hears of it a second time', async () => {
    const s = await known()
    expect(await told()).toHaveLength(1)
    w.clock.now += 1000
    const by = byAutomation(s)
    expect(await record(s, by, beside(s))).toEqual([{ is: 'known', id: expect.any(String), number: 1 }])
    const d = await one(s)
    expect(d).toMatchObject({ state: 'open', question: 'How long is a basket kept?', findings: [expect.anything(), expect.anything()] })
    expect(d.places.map((p) => [p.kind, p.anchor, p.value])).toEqual([['requirement', '2.2', '90 days'], ['code', null, '60 days'], ['requirement', '2.3', '90 days']])
    expect(await steps(s)).toEqual(['found'])
    expect(await told()).toEqual([])
    // the same check again, and the next one that finds only one of the two
    expect((await record(s, by, beside(s))).map((r) => r.is)).toEqual(['known'])
    expect((await record(s, byAutomation(s), beside(s))).map((r) => r.is)).toEqual(['known'])
    expect(await placesNow(s)).toEqual(['2.2', s.file, '2.3'])
    // the code is put right: both sides agree with it, and it is over
    await push(s, { [s.file]: CODE(90) })
    expect(await one(s)).toMatchObject({ state: 'gone', ended: { why: 'agree' } })
  })

  test('both in one call: one, with the places of both; and with a third one of another value: two', async () => {
    const s = await scene()
    const found = [basket(s, { passages: [requirement(s)] }), beside(s), beside(s, { passages: [requirement(s, '1.1', { value: '30 minutes' })] }), basket(s, { passages: [design(s)] })]
    expect(await record(s, byAutomation(s), ...found)).toEqual([
      { is: 'new', id: expect.any(String), number: 1 },
      { is: 'known', id: expect.any(String), number: 1 },
      { is: 'new', id: expect.any(String), number: 2 },
      { is: 'known', id: expect.any(String), number: 1 },
    ])
    expect(await placesNow(s)).toEqual(['2.2', s.file, '2.3', '#clean-up-of-baskets'])
    expect(await placesNow(s, 2)).toEqual(['1.1', s.file])
  })

  test('two of one call for one that is known: it gets the places of both', async () => {
    const s = await known()
    expect((await record(s, byAutomation(s), beside(s), basket(s, { passages: [design(s, { value: '90 days' })] }))).map((r) => [r.is, 'number' in r && r.number])).toEqual([['known', 1], ['known', 1]])
    expect(await placesNow(s)).toEqual(['2.2', s.file, '2.3', '#clean-up-of-baskets'])
  })

  test('after "The code is wrong": the answer stays, and there is no second question', async () => {
    const s = await known()
    expect((await decide(s, P.editor, { answer: 'code_wrong', version: 1 })).status).toBe(200)
    await told()
    expect((await record(s, byAutomation(s), beside(s))).map((r) => r.is)).toEqual(['known'])
    expect(await one(s)).toMatchObject({ state: 'code_wrong', waits: false, decision: { by: { userId: P.editor.userId } } })
    expect(await placesNow(s)).toEqual(['2.2', s.file, '2.3'])
    expect(await steps(s)).toEqual(['found', 'decided'])
    expect(await told()).toEqual([])
  })

  /** Each is a new question. */
  const NEW: Record<string, (s: Scene) => Promise<FoundDifference>> = {
    'after "The text is wrong", which was said of the other passage': async (s) => {
      expect((await decide(s, P.editor, { answer: 'text_wrong', version: 1 })).status).toBe(200)
      return beside(s)
    },
    'after "Not a difference"': async (s) => {
      expect((await decide(s, P.editor, { answer: 'not_a_difference', reason: 'It is only the example.', version: 1 })).status).toBe(200)
      return beside(s)
    },
    'after the first one is gone': async (s) => {
      await push(s, { [s.file]: CODE(90) })
      expect((await one(s)).state).toBe('gone')
      const at = commit(s.host, { [s.file]: CODE(60) })
      return beside(s, { code: [code(s, { commit: at })] })
    },
    'the passage asks for something else': async (s) => beside(s, { passages: [requirement(s, '2.3', { value: '80 days' })] }),
    'nobody said what the passage comes to': async (s) => beside(s, { passages: [requirement(s, '2.3', { value: null })] }),
    'the code says something else than it did': async (s) => {
      const at = commit(s.host, { [s.file]: CODE(45) })
      return beside(s, { code: [code(s, { commit: at, value: '45 days' })] })
    },
    'the lines stand in another file': async (s) => {
      const other = `${s.dir}/clear-wishes.ts`
      return beside(s, { code: [code(s, { commit: commit(s.host, { [other]: CODE() }), path: other })] })
    },
  }
  test('there are seven that are another question', () => expect(Object.keys(NEW)).toHaveLength(7))
  test.each(Object.keys(NEW))('another question: %s', async (name) => {
    const s = await known()
    const found = await NEW[name]!(s)
    expect((await record(s, byAutomation(s, { commit: found.code[0]!.commit }), found)).map((r) => [r.is, 'number' in r && r.number])).toEqual([['new', 2]])
    expect(await placesNow(s)).toEqual(['2.2', s.file])
    expect(await placesNow(s, 2)).toEqual(['2.3', found.code[0]!.path])
  })

  test('the one that is the same goes before one that it stands beside; and one with five places takes no sixth', async () => {
    const s = await scene()
    const more = ['2.4', '2.5', '2.6', '2.7', '2.8']
    await write(s.requirements, REQUIREMENTS('90 days', more.map((id) => `${id} The shop SHALL keep the list ${id} for 90 days.\n`).join('')))
    await record(s, byAutomation(s), basket(s, { passages: more.slice(0, 4).map((id) => requirement(s, id)) }))
    expect((await record(s, byAutomation(s), beside(s))).map((r) => [r.is, 'number' in r && r.number])).toEqual([['new', 2]])
    // the first has the passage, the second has room and stands beside it
    expect((await record(s, byAutomation(s), beside(s, { passages: [requirement(s, '2.5')] }))).map((r) => [r.is, 'number' in r && r.number])).toEqual([['known', 1]])
    expect(await placesNow(s, 2)).toEqual(['2.3', s.file])
    expect((await record(s, byAutomation(s), beside(s, { passages: [requirement(s, '2.8')] }))).map((r) => [r.is, 'number' in r && r.number])).toEqual([['known', 2]])
    expect(await placesNow(s)).toEqual([...more.slice(0, 4), s.file])
    expect(await placesNow(s, 2)).toEqual(['2.3', s.file, '2.8'])
  })

  test('in a pull request: what the default branch has already is not of it; two of its own checks make one, which the merge joins', async () => {
    const s = await known()
    expect((await record(s, byPullRequest(s, { number: 215, merged: false }), beside(s))).map((r) => [r.is, 'number' in r && r.number])).toEqual([['known', 1]])
    // it changed nothing on the default branch
    expect(await placesNow(s)).toEqual(['2.2', s.file])

    const other = await scene()
    await record(other, byPullRequest(other, { merged: false }), basket(other, { passages: [requirement(other)] }))
    expect((await record(other, byPullRequest(other, { merged: false }), beside(other))).map((r) => [r.is, 'number' in r && r.number])).toEqual([['known', 1]])
    expect(await one(other)).toMatchObject({ beforeMerge: true, places: [{ anchor: '2.2' }, { kind: 'code' }, { anchor: '2.3' }] })
    // of another pull request: its own, until one of them is merged
    expect((await record(other, byPullRequest(other, { number: 215, merged: false }), beside(other, { passages: [design(other)] }))).map((r) => [r.is, 'number' in r && r.number])).toEqual([['new', 2]])
    const merge = (number: number) => settlePullRequest(env, A, other.projectId, { ...pr(other, number), mergedAt: new Date(w.clock.now) })
    expect(await merge(214)).toEqual({ counted: 1, same: 0, ended: 0, back: 0 })
    expect(await merge(215)).toEqual({ counted: 0, same: 1, ended: 0, back: 0 })
    expect(await placesNow(other)).toEqual(['2.2', other.file, '2.3', '#clean-up-of-baskets'])
    expect(await one(other, 2)).toMatchObject({ state: 'gone', ended: { why: 'same', sameAs: 1 } })
  })
})

// ── a pull request that is not merged ───────────────────────────────────────

describe('a pull request', () => {
  const settle = (s: Scene, o: { number?: number; merged: boolean }) => settlePullRequest(env, A, s.projectId, { ...pr(s, o.number), mergedAt: o.merged ? new Date(w.clock.now) : null })

  test('before its merge nobody waits for what was found in it; the merge counts it, once', async () => {
    const s = await scene()
    await record(s, byPullRequest(s, { merged: false }), basket(s))
    expect(await list(s, '', P.owner)).toEqual([])
    expect(await counts(s, P.owner)).toEqual({ mine: 0, waiting: 0, decided: 0, gone: 0, documents: [] })
    expect(await list(s, 'state=all&pullRequest=214')).toMatchObject([{ beforeMerge: true, waits: false, state: 'open' }])
    expect(await told()).toEqual([])
    // the next commit of the same pull request finds it again
    await record(s, byPullRequest(s, { merged: false }), basket(s))
    expect((await list(s)).map((d) => d.findings.length)).toEqual([2])
    expect(await settle(s, { merged: true })).toEqual({ counted: 1, same: 0, ended: 0, back: 0 })
    expect(await settle(s, { merged: true })).toEqual({ counted: 0, same: 0, ended: 0, back: 0 })
    expect(await one(s, 1, P.owner)).toMatchObject({ beforeMerge: false, waits: true, waitsForMe: true, since: new Date(w.clock.now).toISOString(), responsible: { userId: P.owner.userId } })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
    expect(await steps(s)).toEqual(['found', 'merged'])
  })

  test('closed without a merge: gone, and not opened by anybody; made again with the pull request', async () => {
    const s = await scene()
    await record(s, byPullRequest(s, { merged: false }), basket(s))
    expect(await settle(s, { merged: false })).toEqual({ counted: 0, same: 0, ended: 1, back: 0 })
    expect(await one(s, 1, P.editor)).toMatchObject({ state: 'gone', ended: { why: 'not_merged', commit: null }, may: { reopen: false } })
    expect(failure(await reopen(s, P.editor))).toEqual([409, 'conflict', 'gone'])
    expect(await told()).toEqual([])
    // somebody opens the pull request again: its next check finds the same one
    expect((await record(s, byPullRequest(s, { merged: false }), basket(s))).map((r) => r.is)).toEqual(['opened_again'])
    expect(await list(s)).toMatchObject([{ number: 1, beforeMerge: true, state: 'open' }])
  })

  test('what the default branch has already gets another finding, and its places stay those of the default branch', async () => {
    const s = await withBasket()
    const at = commit(s.host, { [s.file]: CODE(60, 5) })
    expect((await record(s, byPullRequest(s, { number: 300, merged: false, commit: at }), basket(s, { code: [code(s, { commit: at })] }))).map((r) => r.is)).toEqual(['known'])
    const d = await one(s)
    expect([d.places[2]!.code!.commit, d.findings.map((f) => f.pullRequest)]).toEqual([s.commit, [300, 214]])
  })

  test('two pull requests with the same difference: one when both are merged', async () => {
    const s = await scene()
    await record(s, byPullRequest(s, { number: 1, merged: false }), basket(s))
    expect((await record(s, byPullRequest(s, { number: 2, merged: false }), basket(s))).map((r) => r.is)).toEqual(['new'])
    expect(await settle(s, { number: 2, merged: true })).toEqual({ counted: 1, same: 0, ended: 0, back: 0 })
    expect(await settle(s, { number: 1, merged: true })).toEqual({ counted: 0, same: 1, ended: 0, back: 0 })
    expect(await one(s, 1)).toMatchObject({ state: 'gone', ended: { why: 'same', sameAs: 2 } })
    expect((await one(s, 2)).findings.map((f) => f.pullRequest).sort()).toEqual([1, 2])
    expect((await list(s, '')).map((d) => d.number)).toEqual([2])
    // the automation joins the one that counts
    expect(await record(s, byAutomation(s), basket(s))).toMatchObject([{ is: 'known', number: 2 }])
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 2 }])
  })

  test('a check of a merged pull request after its automation run, and the other way round: one record', async () => {
    for (const order of [0, 1]) {
      const s = await scene()
      const both = [byPullRequest(s), byAutomation(s)]
      for (const by of order ? both.reverse() : both) await record(s, by, basket(s))
      expect((await list(s)).map((d) => [d.number, d.findings.map((f) => f.by).sort(), d.pullRequest?.number])).toEqual([[1, ['automation', 'pull_request'], 214]])
    }
  })
})

// ── the states ──────────────────────────────────────────────────────────────

describe('what people do', () => {
  test('each answer needs its right, and is refused to the others without a trace', async () => {
    const answers = { code_wrong: {}, text_wrong: {}, not_a_difference: { reason: 'It is only the example.' }, asked: { userId: P.owner.userId } }
    for (const [answer, more] of Object.entries(answers)) {
      const s = await withBasket()
      for (const who of [P.viewer, P.commenter]) expect(failure(await decide(s, who, { answer, ...more }))).toEqual([403, 'forbidden'])
      for (const who of [P.viewer, P.commenter]) expect([failure(await handOver(s, who, null)), failure(await reopen(s, who))]).toEqual([[403, 'forbidden'], [403, 'forbidden']])
      expect(await one(s)).toMatchObject({ state: 'open', version: 1 })
      expect((await one(s, 1, P.editor)).may).toEqual({ codeWrong: true, textWrong: true, notADifference: true, mustStay: true, ask: true, handOver: true, reopen: false, again: false, takeTests: false })
      const res = await decide(s, P.editor, { answer, ...more })
      expect([res.status, res.body.state, res.body.version]).toEqual([200, answer, 2])
      // the same once more changes nothing
      expect((await decide(s, P.editor, { answer, ...more })).body).toEqual(res.body)
      const open = await reopen(s, P.editor)
      expect([open.status, open.body.state, open.body.decision, open.body.asked]).toEqual([200, 'open', null, null])
      expect((await reopen(s, P.editor)).body.version).toBe(3)
      expect(await steps(s)).toEqual(['found', answer === 'asked' ? 'asked' : 'decided', 'reopened'])
    }
  })

  test('another answer after the first is refused with who decided; one to an older record too', async () => {
    const s = await withBasket()
    expect((await decide(s, P.editor, { answer: 'text_wrong' })).status).toBe(200)
    const late = await decide(s, P.owner, { answer: 'code_wrong' })
    expect(failure(late)).toEqual([409, 'conflict', 'decided'])
    expect(late.body.error.details).toMatchObject({ state: 'text_wrong', by: expect.any(String), at: expect.any(String) })
    await reopen(s, P.owner)
    expect(failure(await decide(s, P.editor, { answer: 'code_wrong', version: 1 }))).toEqual([409, 'conflict', 'changed'])
    expect((await decide(s, P.editor, { answer: 'code_wrong', version: 3 })).status).toBe(200)
  })

  test('an answer can name the side that is right: it is kept, in the audit row too, and goes with the answer', async () => {
    const s = await scene()
    // the requirement, the design and the code say three things
    const passages = [requirement(s), design(s, { value: '30 days' })]
    await record(s, byAutomation(s), basket(s, { passages }))
    const d = await one(s, 1, P.editor)
    expect(d.places.map((p) => [p.kind, p.position])).toEqual([['requirement', 1], ['design', 2], ['code', 3]])
    const refused = async (body: object) => [(await decide(s, P.editor, body)).status, (await decide(s, P.editor, body)).body.error.details?.[0]?.path]
    // the code cannot be both wrong and right; a side that is not there; no number; not for the answers that name none
    expect(await refused({ answer: 'code_wrong', right: 3 })).toEqual([400, 'body.right'])
    for (const answer of ['code_wrong', 'text_wrong']) expect(await refused({ answer, right: 4 })).toEqual([400, 'body.right'])
    for (const right of [0, 6, 1.5, '1', null]) expect((await decide(s, P.editor, { answer: 'code_wrong', right })).status).toBe(400)
    expect((await decide(s, P.editor, { answer: 'not_a_difference', reason: 'It is only the example.', right: 1 })).status).toBe(400)
    expect((await decide(s, P.editor, { answer: 'asked', userId: P.owner.userId, right: 1 })).status).toBe(400)
    expect(await steps(s)).toEqual(['found'])

    const res = await decide(s, P.editor, { answer: 'code_wrong', right: 2, version: d.version })
    expect([res.status, res.body.state, res.body.decision.right]).toEqual([200, 'code_wrong', 2])
    // the same again changes nothing, also without the side; another side is another answer
    expect((await decide(s, P.owner, { answer: 'code_wrong', right: 2 })).body.version).toBe(2)
    expect((await decide(s, P.owner, { answer: 'code_wrong' })).body.version).toBe(2)
    expect(failure(await decide(s, P.owner, { answer: 'code_wrong', right: 1 }))).toEqual([409, 'conflict', 'decided'])
    expect((await audited(s)).at(-1)).toMatchObject({ action: 'decided', details: { answer: 'code_wrong', right: 2 } })

    // taken back: the side goes with it, and the next answer may name none
    expect((await reopen(s, P.editor)).body.decision).toBeNull()
    expect((await decide(s, P.editor, { answer: 'text_wrong' })).body.decision.right).toBeNull()
    expect((await audited(s)).at(-1)!.details).not.toHaveProperty('right')
    await reopen(s, P.editor)
    expect((await decide(s, P.editor, { answer: 'text_wrong', right: 3 })).body.decision.right).toBe(3)
  })

  test('two people name another side at one moment: one stays, the other hears who was first', async () => {
    const s = await scene()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s), design(s, { value: '30 days' })] }))
    const said = await Promise.all([decide(s, P.editor, { answer: 'code_wrong', right: 1 }), decide(s, P.owner, { answer: 'code_wrong', right: 2 })])
    expect(said.map((r) => r.status).sort()).toEqual([200, 409])
    expect((await one(s)).decision!.right).toBe(said[0]!.status === 200 ? 1 : 2)
    expect(await steps(s)).toEqual(['found', 'decided'])
  })

  test('two people at one moment: one answer stays, the other hears who was first', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await withBasket()
      const said = await Promise.all([decide(s, P.editor, { answer: 'code_wrong' }), decide(s, P.owner, { answer: 'text_wrong' }), decide(s, P.editor, { answer: 'code_wrong' })])
      expect(said.map((r) => r.status).filter((c) => c === 200).length).toBeGreaterThan(0)
      expect(said.every((r) => r.status === 200 || failure(r)[2] === 'decided')).toBe(true)
      expect(await steps(s)).toEqual(['found', 'decided'])
    }
  })

  test('somebody else must say: they are told at once, it waits for them, and they answer', async () => {
    const s = await withBasket()
    await told()
    for (const userId of [P.viewer.userId, P.outsider.userId, crypto.randomUUID()]) expect(failure(await decide(s, P.owner, { answer: 'asked', userId }))).toEqual([400, 'validation_failed'])
    const res = await decide(s, P.owner, { answer: 'asked', userId: P.editor.userId, words: 'You wrote the requirement.' })
    expect(res.body).toMatchObject({ state: 'asked', waits: true, waitsForMe: false, asked: { person: { userId: P.editor.userId }, by: { userId: P.owner.userId }, words: 'You wrote the requirement.' } })
    expect(await toldNow()).toEqual([{ who: 'editor', differences: 1, number: 1 }])
    expect((await list(s, 'mine=true', P.editor)).map((d) => d.number)).toEqual([1])
    expect(await list(s, 'mine=true', P.owner)).toEqual([])
    expect((await counts(s, P.editor)).mine).toBe(1)
    // whoever was asked leaves: it is again for the one who looks after it
    await w.t.admin`delete from memberships where org_id = ${A} and user_id = ${P.editor.userId}`
    try {
      expect((await counts(s, P.owner)).mine).toBe(1)
    } finally {
      await addMember(w, A, P.editor, 'editor')
    }
    await w.t.db.withOrg(A, (tx) => putMember(tx, sctx, actor(), s.projectId, P.editor.userId, 'editor'), { userId: P.owner.userId })
    expect((await decide(s, P.editor, { answer: 'text_wrong' })).body).toMatchObject({ state: 'text_wrong', asked: { words: 'You wrote the requirement.' } })
    expect(await toldNow()).toEqual([])
  })

  test('given to somebody: they look after it, and are told; to nobody: whoever fits', async () => {
    const s = await withBasket()
    await told()
    expect(failure(await handOver(s, P.owner, P.commenter.userId))).toEqual([400, 'validation_failed'])
    expect((await handOver(s, P.owner, P.editor.userId)).body).toMatchObject({ responsible: { userId: P.editor.userId, why: 'person' }, version: 2 })
    expect((await handOver(s, P.owner, P.editor.userId)).body.version).toBe(2)
    expect(await toldNow()).toEqual([{ who: 'editor', differences: 1, number: 1 }])
    // to oneself: no message
    expect((await handOver(s, P.owner, P.owner.userId)).status).toBe(200)
    expect(await toldNow()).toEqual([])
    expect((await handOver(s, P.owner, null)).body).toMatchObject({ responsible: { userId: P.owner.userId, why: 'drift_settings' }, waits: true })
    expect((await audited(s)).slice(1).map((r) => [r.details.from, r.details.to])).toEqual([[P.owner.userId, P.editor.userId], [P.editor.userId, P.owner.userId]])
    await decide(s, P.editor, { answer: 'code_wrong' })
    await reopen(s, P.editor)
    expect((await told()).map((t) => t.who)).toContain('owner')
  })

  test('"no difference" stays an answer when it is found again, until a side says something else', async () => {
    const s = await withBasket()
    await decide(s, P.editor, { answer: 'not_a_difference', reason: 'It is only the example.' })
    expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['known'])
    expect(await one(s)).toMatchObject({ state: 'not_a_difference', decision: { reason: 'It is only the example.' } })
    w.clock.now += 1000
    // a push that brings both to one value: a person said so already
    await push(s, { [s.file]: CODE(90) })
    expect((await one(s)).state).toBe('not_a_difference')
    const at = await push(s, { [s.file]: CODE(45) })
    expect((await one(s)).state).toBe('not_a_difference')
    w.clock.now += 1000
    expect((await record(s, byAutomation(s, { commit: at }), basket(s, { code: [code(s, { commit: at, value: '45 days' })] }))).map((r) => r.is)).toEqual(['opened_again'])
    expect(await one(s)).toMatchObject({ state: 'open', decision: null, waits: true })
    expect(await steps(s)).toEqual(['found', 'decided', 'reopened'])
  })

  test('a decided one that is found again keeps its answer; a gone one opens', async () => {
    const s = await withBasket()
    await decide(s, P.editor, { answer: 'code_wrong' })
    expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['known'])
    expect((await one(s)).state).toBe('code_wrong')
    // a check of the agent says that it agrees now
    const id = (await one(s)).id
    expect(await endDifferences(env, A, s.projectId, [id], { repositoryId: git.github, commit: s.commit })).toBe(1)
    expect(await endDifferences(env, A, s.projectId, [id], { repositoryId: git.github, commit: s.commit })).toBe(0)
    expect(failure(await decide(s, P.editor, { answer: 'text_wrong' }))).toEqual([409, 'conflict', 'gone'])
    expect(failure(await handOver(s, P.editor, P.editor.userId))).toEqual([409, 'conflict', 'gone'])
    await told()
    expect((await record(s, byPullRequest(s, { number: 230 }), basket(s))).map((r) => r.is)).toEqual(['opened_again'])
    expect(await one(s)).toMatchObject({ state: 'open', pullRequest: { number: 230 } })
    expect(await told()).toEqual([{ who: 'owner', differences: 1, number: 1 }])
  })

  test('empty, wrong and too large input is refused, and nothing is stored', async () => {
    const s = await withBasket()
    const bodies: unknown[] = [undefined, {}, { answer: 'maybe' }, { answer: 'not_a_difference' }, { answer: 'not_a_difference', reason: '   ' }, { answer: 'asked' }, { answer: 'asked', userId: 'me' }, { answer: 'code_wrong', reason: 'x'.repeat(DIFFERENCE_LIMITS.reasonChars + 1) }, { answer: 'code_wrong', version: 0 }, { answer: 'code_wrong', more: 1 }]
    for (const body of bodies) expect([body, (await decide(s, P.editor, body)).status]).toEqual([body, 400])
    expect((await decide(s, P.editor, { answer: 'code_wrong', reason: 'x'.repeat(2_000_000) })).status).toBe(413)
    expect((await app.call(P.editor, 'POST', path(s, '/1/hand-over'), {})).status).toBe(400)
    for (const query of ['state=perhaps', 'limit=0', 'limit=1000', 'documentId=1', 'cursor=!', `cursor=${Buffer.from('d.1.x').toString('base64url')}`, `cursor=${Buffer.from('d.9999999999999999.1').toString('base64url')}`, 'pullRequest=-1', 'pullRequest=99999999999', 'mine=1']) expect([query, (await app.call(P.viewer, 'GET', path(s, `?${query}`))).status]).toEqual([query, 400])
    for (const number of ['0', 'x', '1.5', '9999999999']) expect([number, (await app.call(P.viewer, 'GET', path(s, `/${number}`))).status]).toEqual([number, 400])
    expect((await app.call(P.viewer, 'GET', path(s, '/2'))).status).toBe(404)
    expect(await one(s)).toMatchObject({ state: 'open', version: 1 })
    expect(await steps(s)).toEqual(['found'])
  })
})

// ── what a check may give ───────────────────────────────────────────────────

describe('what cannot be written down', () => {
  test('is refused with the reason, and the others of the same call are kept', async () => {
    const s = await scene()
    const other = await scene()
    const found: Array<[FoundDifference, string]> = [
      [basket(s, { question: ' \n ' }), 'no_question'],
      [basket(s, { passages: [], code: [] }), 'no_place'],
      [basket(s, { passages: Array.from({ length: 5 }, () => requirement(s)) }), 'too_many_places'],
      [basket(s, { passages: [requirement(other)] }), 'document_not_found'],
      [basket(s, { passages: [requirement(s, '9.9')] }), 'place_not_found'],
      [basket(s, { code: [{ ...code(s), repositoryId: git.gitlab }] }), 'repository_not_connected'],
      [basket(s, { code: [{ ...code(s), code: '  \n' }] }), 'no_code'],
      [basket(s, { code: [{ ...code(s), commit: 'main' }] }), 'no_code'],
      [basket(s, { code: [{ ...code(s), lineFrom: 0 }] }), 'no_code'],
      [basket(s, { code: [{ ...code(s), path: '' }] }), 'no_code'],
    ]
    const said = await record(s, byAutomation(s), ...found.map(([f]) => f), basket(s))
    expect(said).toEqual([...found.map(([, problem]) => ({ is: 'refused', problem })), { is: 'new', id: expect.any(String), number: 1 }] as never)
    expect(await list(s)).toHaveLength(1)
  })

  test('nothing in an archived project, or while the switch is off', async () => {
    const s = await scene()
    on.differences = false
    expect(await record(s, byAutomation(s), basket(s))).toEqual([])
    on.differences = true
    await w.t.admin`update spec_projects set archived_at = now() where id = ${s.projectId}`
    expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['refused'])
    expect(await w.t.admin`select 1 from drift_differences where project_id = ${s.projectId}`).toHaveLength(0)
  })

  test('long words are cut, and a key or a password in an extract is hidden, wherever it is read', async () => {
    const s = await scene()
    const secret = ['ghp', 'R2d2C3poR2d2C3poR2d2C3poR2d2C3poR2d2'].join('_')
    const password = ['hunter', '2-Basket!'].join('')
    const text = `const password = '${password}'\nconst KEEP_DAYS = 60 // ${secret}\nconst url = 'postgres://shop:${password}@db.test/shop'\n${'const LONG = "x"\n'.repeat(60)}`
    const at = commit(s.host, { [s.file]: text })
    await write(s.design, DESIGN().replace('every night.', `every night with ${secret}.`))
    await record(s, byAutomation(s, { commit: at }), {
      question: `How long is ${secret} kept? ${'long '.repeat(100)}`,
      passages: [design(s, { says: null, value: null }), { documentId: s.design, anchor: 'Clean-up of baskets', value: '90 days' }, requirement(s)].slice(1),
      code: [{ ...code(s, { commit: at }), lineFrom: 1, code: text }],
      opinion: { side: 'unsure', reason: `Because of ${secret} ${'and '.repeat(300)}` },
    })
    const d = await one(s)
    const words = JSON.stringify(d) + JSON.stringify(await w.t.admin`select to_jsonb(d) as d, (select jsonb_agg(to_jsonb(p)) from drift_difference_places p where p.difference_id = d.id) as p from drift_differences d where d.project_id = ${s.projectId}`)
    expect([words.includes(secret), words.includes(password)]).toEqual([false, false])
    expect(d.question.length).toBeLessThanOrEqual(DIFFERENCE_LIMITS.questionChars)
    const place = d.places.find((p) => p.kind === 'code')!
    expect(place.says!.length).toBeLessThanOrEqual(DIFFERENCE_LIMITS.codeChars)
    expect(place.says).toContain('KEEP_DAYS')
    expect(place.code!.lineTo - place.code!.lineFrom).toBeLessThan(20)
    await decide(s, P.editor, { answer: 'not_a_difference', reason: `It is ${secret}` })
    expect(JSON.stringify(await one(s))).not.toContain(secret)
  })
})

// ── places ──────────────────────────────────────────────────────────────────

describe('its places', () => {
  test('three, or only the code and the requirement; two criteria for one constant end together', async () => {
    const s = await scene()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    expect((await one(s)).places.map((p) => p.kind)).toEqual(['requirement', 'code'])
    // the second check knows the design too
    await record(s, byAutomation(s), basket(s))
    expect((await one(s)).places.map((p) => p.kind)).toEqual(['requirement', 'code', 'design'])

    const two = await scene()
    await record(two, byAutomation(two), basket(two, { passages: [requirement(two, '2.2'), requirement(two, '2.3')] }))
    expect((await one(two)).places.map((p) => p.anchor)).toEqual(['2.2', '2.3', null])
    // one of the two changed: they still do not agree
    await write(two.requirements, REQUIREMENTS().replace('basket for 90 days', 'basket for 60 days'))
    expect(await one(two)).toMatchObject({ state: 'open', places: [{ value: '60 days' }, { value: '90 days' }, { value: '60 days' }] })
    await write(two.requirements, REQUIREMENTS('60 days'))
    expect(await one(two)).toMatchObject({ state: 'gone', ended: { why: 'agree', document: { id: two.requirements }, commit: null } })
  })

  test('since when a side says so, and who wrote it', async () => {
    const s = await scene()
    await record(s, byPullRequest(s), basket(s))
    const d = await one(s)
    expect(d.places[2]).toMatchObject({ since: d.pullRequest!.mergedAt, by: { name: 'mia-member' } })
    w.clock.now += 86_400_000
    await write(s.design, DESIGN('80 days'), P.owner)
    expect((await one(s)).places[1]).toMatchObject({ value: '80 days', says: 'It deletes baskets that nobody opened for 80 days.', by: { userId: P.owner.userId } })
  })

  test('who agreed to a document, as long as its text is the one that they agreed to', async () => {
    const s = await scene({ live: true })
    await record(s, byAutomation(s), basket(s))
    const agreed = async (who = P.viewer) => (await one(s, 1, who)).places.map((p) => p.agreed)
    expect(await agreed()).toEqual([null, null, null])
    const approve = async (who: Person, phase: 'requirements' | 'design') => {
      const [d] = (await w.t.admin`select revision::int as revision from spec_documents where id = ${s[phase]}`) as Array<{ revision: number }>
      const res = await app.call(who, 'POST', `${org()}/specs/${s.specId}/phases/${phase}/approve`, { revision: d!.revision })
      expect([res.status, res.body?.error]).toEqual([200, undefined])
    }
    expect((await app.call(P.owner, 'PATCH', `${org()}/specs/${s.specId}/approval-policy`, { required: 2 })).status).toBe(200)
    await approve(P.admin, 'requirements')
    expect(await agreed()).toMatchObject([{ by: { userId: P.admin.userId }, others: 0 }, null, null])
    w.clock.now += 60_000
    await approve(P.owner, 'requirements')
    const now = new Date(w.clock.now).toISOString()
    // the last one, and how many others; the list says the same
    expect(await agreed()).toEqual([{ by: { userId: P.owner.userId, name: expect.any(String) }, at: now, others: 1 }, null, null])
    expect((await list(s))[0]!.places[0]!.agreed).toMatchObject({ others: 1 })
    await write(s.requirements, REQUIREMENTS('45 days'))
    expect(await agreed()).toEqual([null, null, null])
  })

  test('the changed text of the documents ends it, and opens it again; the audit row has the revision', async () => {
    const s = await withBasket()
    await told()
    await write(s.requirements, REQUIREMENTS('60 days'))
    expect((await one(s)).state).toBe('open')
    await write(s.design, DESIGN('sixty days'))
    const d = await one(s)
    expect(d).toMatchObject({ state: 'gone', ended: { why: 'agree', document: { id: s.design }, revision: expect.any(Number) } })
    expect((await audited(s)).at(-1)).toMatchObject({ action: 'gone', actor: P.editor.userId, details: { document_id: s.design, revision: d.ended!.revision } })
    await write(s.requirements, REQUIREMENTS('90 days'))
    // who wrote the text as it is now is asked from now on
    expect(await one(s)).toMatchObject({ state: 'open', waits: true, responsible: { userId: P.editor.userId, why: 'wrote', document: { id: s.requirements } } })
    expect(await told()).toEqual([{ who: 'editor', differences: 1, number: 1 }])
    expect(await steps(s)).toEqual(['found', 'gone', 'reopened'])
  })

  test('text that moves, gets another number or other words around it is followed', async () => {
    const s = await withBasket()
    const v = (await one(s)).version
    await write(s.requirements, `Some words before.\n\n${REQUIREMENTS()}`)
    expect((await one(s)).version).toBe(v)
    await write(s.requirements, REQUIREMENTS().replace('2.2 The', '2.2 The shop SHALL show it.\n2.3 The').replace('2.3 The shop SHALL delete', '2.4 The shop SHALL delete'))
    expect((await one(s)).places[0]).toMatchObject({ anchor: '2.3', value: '90 days', gone: false })
    await write(s.design, DESIGN().replace('## Clean-up of baskets', '## Clean-up of old baskets'))
    expect((await one(s)).places[1]).toMatchObject({ heading: 'Clean-up of old baskets', gone: false, value: '90 days' })
  })

  test('a passage that somebody took out: two sides are left; when only one is, nobody has to answer', async () => {
    const s = await withBasket()
    await write(s.design, DESIGN().replace(/## Clean-up of baskets[\s\S]*(?=## Sign-in)/, ''))
    expect(await one(s)).toMatchObject({ state: 'open', waits: true, places: [{ gone: false }, { gone: true }, { gone: false }] })
    await write(s.requirements, REQUIREMENTS().replace(/2\.2 .*\n/, '').replace('2.3', '2.2'))
    const d = await one(s)
    expect([d.state, d.waits]).toEqual(['open', false])
    expect((await counts(s)).waiting).toBe(0)
    // it comes back
    await write(s.requirements, REQUIREMENTS())
    expect(await one(s)).toMatchObject({ waits: true })
  })
})

describe('what goes away', () => {
  test('a deleted document, a deleted spec: nobody has to answer until it comes back', async () => {
    const s = await scene()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    const deleted = await app.call(P.owner, 'DELETE', `${org()}/specs/${s.specId}`)
    expect(deleted.status).toBeLessThan(300)
    expect(await one(s)).toMatchObject({ state: 'open', waits: false, places: [{ kind: 'requirement', gone: true }, { gone: false }] })
    expect(await list(s, '')).toEqual([])
    expect(await counts(s)).toMatchObject({ waiting: 0, documents: [] })
    expect(await told()).toEqual([])
    // the check finds nothing to say about a document that is not there
    expect(await record(s, byAutomation(s), basket(s))).toEqual([{ is: 'refused', problem: 'document_not_found' }])
    expect((await app.call(P.owner, 'POST', `${org()}/specs/${s.specId}/restore`)).status).toBeLessThan(300)
    expect(await list(s, '')).toHaveLength(1)
    // for good: its words go with it
    await w.t.admin`delete from specs where id = ${s.specId}`
    expect(await one(s)).toMatchObject({ waits: false, places: [{ kind: 'code' }, { kind: 'requirement', gone: true, says: null, document: null }] })
  })

  test('a repository that is disconnected, and connected again', async () => {
    const s = await scene()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    expect((await app.call(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${s.at}`)).status).toBeLessThan(300)
    expect(await one(s)).toMatchObject({ waits: false, state: 'open', places: [{ gone: false }, { gone: true, says: 'const KEEP_DAYS = 60' }] })
    // a push says nothing to this project any more
    await push(s, { [s.file]: CODE(90) })
    expect((await one(s)).state).toBe('open')
    expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: git.github })).status).toBe(201)
    expect((await one(s)).waits).toBe(true)
    // the next push brings what was missed
    await push(s, { [`${s.dir}/other.ts`]: 'export {}\n' })
    expect((await one(s)).state).toBe('gone')
  })

  test('a repository that Nexgile may not read for a while: its differences wait on, say so, and go on where they stopped', async () => {
    const s = await scene()
    await record(s, byAutomation(s), basket(s, { passages: [requirement(s)] }))
    const overview = async (as: Person = P.owner) => {
      const res = await app.call(as, 'GET', path(s, '/overview?show=waiting'))
      expect(res.status).toBe(200)
      return DifferenceOverview.parse(res.body)
    }
    const listed = async () => (await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/repositories`)).body.items.map((r: { removed: boolean; unread: unknown }) => [r.removed, r.unread])
    const since = new Date(Date.now() - 3_600_000)
    const iso = since.toISOString()
    const [{ id: app_ }] = (await w.t.admin`select installation_id as id from repositories where id = ${git.github}`) as [{ id: string }]
    const back = async () => {
      await w.t.admin`update repositories set removed_at = null where id = ${git.github}`
      await w.t.admin`update git_installations set removed_at = null, suspended_at = null where id = ${app_}`
      await w.t.admin`delete from git_token_credentials where installation_id = ${app_}`
    }
    expect((await overview()).unread).toEqual([])
    expect((await one(s)).places[1]!.code!.unread).toBeNull()
    expect(await listed()).toEqual([[false, null]])
    const ends: Array<[string, () => Promise<unknown>, { why: string; since: string | null }]> = [
      ['the app is taken away from it', () => w.t.admin`update repositories set removed_at = ${since} where id = ${git.github}`, { why: 'removed', since: iso }],
      ['the app is uninstalled', () => w.t.admin`update git_installations set removed_at = ${since} where id = ${app_}`, { why: 'removed', since: iso }],
      ['the app is suspended', () => w.t.admin`update git_installations set suspended_at = ${since} where id = ${app_}`, { why: 'suspended', since: iso }],
      [
        'the host refuses the token',
        () => w.t.admin`insert into git_token_credentials (installation_id, org_id, base_url, host, username, label, token_encrypted, state, validated_at) values (${app_}, ${A}, 'https://git.example.test', 'git.example.test', 'x', 'x', '\\x00', 'invalid', now())`,
        { why: 'refused', since: null },
      ],
    ]
    try {
      for (const [what, end, unread] of ends) {
        await end()
        const now = await overview()
        expect([what, now.unread]).toEqual([what, [{ repository: GITHUB, provider: 'github', ...unread }] as never])
        // nobody changed the code or the document: it is still a question, and its last lines are there
        expect([what, now.counts.waiting, now.items.length]).toEqual([what, 1, 1])
        expect(await one(s)).toMatchObject({ waits: true, state: 'open', places: [{ gone: false }, { gone: false, says: 'const KEEP_DAYS = 60', code: { repository: GITHUB, unread } }] })
        expect(await listed()).toEqual([[what === ends[0]![0], unread]])
        await back()
        expect([what, (await overview()).unread]).toEqual([what, []])
      }
      // somebody can answer meanwhile, and take it back
      await w.t.admin`update repositories set removed_at = ${since} where id = ${git.github}`
      expect((await decide(s, P.owner, { answer: 'not_a_difference', reason: 'The law says 60 days here.' })).status).toBe(200)
      expect((await overview()).counts).toMatchObject({ waiting: 0, decided: 1 })
      expect((await overview()).unread).toHaveLength(1)
      expect((await reopen(s, P.owner)).status).toBe(200)
      expect((await overview()).counts.waiting).toBe(1)
      // a repository that a person takes out of the project is not one that cannot be read
      expect((await app.call(P.owner, 'DELETE', `${org()}/spec-projects/${s.projectId}/repositories/${s.at}`)).status).toBeLessThan(300)
      expect(await overview()).toMatchObject({ unread: [], counts: { waiting: 0 } })
      expect((await one(s)).places[1]).toMatchObject({ gone: true, code: { unread: null } })
      await back()
      expect((await app.call(P.owner, 'POST', `${org()}/spec-projects/${s.projectId}/repositories`, { gitRepositoryId: git.github })).status).toBe(201)
      expect((await overview()).counts.waiting).toBe(1)
      await push(s, { [s.file]: CODE(90) })
      expect((await one(s)).state).toBe('gone')
    } finally {
      await back()
    }
  })

  test('two documents that differ do not need a repository', async () => {
    const s = await scene({ repository: false })
    await record(s, byAutomation(s), basket(s, { code: [], passages: [requirement(s), design(s, { value: '80 days' })] }))
    expect(await one(s)).toMatchObject({ waits: true, places: [{ kind: 'requirement' }, { kind: 'design' }] })
  })

  test('the constant is gone from its file: it says so, and stays for the next check; it moved to another file: it is followed', async () => {
    const s = await withBasket()
    const path = `${s.dir}/limits.ts`
    await push(s, { [s.file]: CODE().replace(/const KEEP_DAYS.*\n/, "import { KEEP_DAYS } from './limits'\n"), [path]: 'export const KEEP_DAYS = 60\n' })
    expect((await one(s)).places[2]).toMatchObject({ gone: false, value: '60 days', code: { path, lineFrom: 1 } })
    await push(s, { [path]: null })
    expect(await one(s)).toMatchObject({ state: 'open', waits: true, places: [{ gone: false }, { gone: false }, { gone: true }] })
    // it comes back with the right number
    await push(s, { [path]: 'export const KEEP_DAYS = 90\n' })
    expect(await one(s)).toMatchObject({ state: 'gone', places: [{}, {}, { gone: false, value: '90 days' }] })
  })

  test('a renamed file keeps it; a deleted branch and a push that dropped commits do no harm', async () => {
    const s = await withBasket()
    const path = `${s.dir}/delete-baskets.ts`
    await push(s, { [s.file]: null, [path]: CODE() })
    expect((await one(s)).places[2]).toMatchObject({ gone: false, code: { path } })
    await deps.git.bus.publish(pushEvent(s.host, 'main', headOf(s.host), null))
    await deps.git.bus.publish(pushEvent(s.host, 'feature/other', null, headOf(s.host)))
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([])
    // the branch is put back to the commit before, and goes on from there
    Bun.spawnSync(['git', '-C', repo.github.dir, 'update-ref', 'refs/heads/main', s.commit])
    const back = commit(s.host, { [s.file]: CODE(90) })
    await deps.git.bus.publish(pushEvent(s.host, 'main', null, back))
    await follow()
    expect((await one(s)).places[2]!.code!.commit).toBe(back)
  })

  test('a project whose system was switched off: no push changes a difference, also not one that waited; opened again, the next push goes on', async () => {
    const s = await withBasket()
    const before = headOf(s.host)
    const after = commit(s.host, { [s.file]: CODE(90) })
    await deps.git.bus.publish(pushEvent(s.host, 'main', before, after))
    const open = await switchOff(w.t.admin, A, s.projectId)
    const asked = gh.requests.length
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([null])
    await deps.git.bus.publish(pushEvent(s.host, 'main', after, commit(s.host, { [s.file]: `${CODE(90)}\n` })))
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([])
    expect(gh.requests.length).toBe(asked)
    expect((await one(s)).state).toBe('open')
    await open()
    await push(s, { [`${s.dir}/other.ts`]: 'export const OTHER = 1\n' })
    expect((await one(s)).state).toBe('gone')
  })

  test('a host that limits calls or fails: the job runs again; the file is never read twice for nothing', async () => {
    const s = await withBasket()
    const before = headOf(s.host)
    const after = commit(s.host, { [s.file]: CODE(90) })
    await deps.git.bus.publish(pushEvent(s.host, 'main', before, after))
    const reset = Math.floor(Date.now() / 1000) + 120
    gh.fault({ method: 'GET', path: /\/compare\//, status: 403, times: 1, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) }, body: { message: 'API rate limit exceeded' } })
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([expect.any(RetryJobAt)])
    gh.fault({ method: 'GET', path: /\/contents\//, status: 502, times: 20 })
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([expect.any(Error)])
    expect((await one(s)).state).toBe('open')
    gh.clearFaults()
    expect(await run(DIFFERENCES_PUSH_JOB)).toEqual([null])
    expect((await one(s)).state).toBe('gone')
  })

  test('a check, two pushes and a change of the text at one moment: no error, and what is there is right', async () => {
    for (let i = 0; i < 4; i++) {
      const s = await withBasket()
      const at = commit(s.host, { [s.file]: CODE(45) })
      await deps.git.bus.publish(pushEvent(s.host, 'main', s.commit, at))
      const last = commit(s.host, { [s.file]: CODE(60, 2) })
      await deps.git.bus.publish(pushEvent(s.host, 'main', at, last))
      const all = await Promise.allSettled([
        run(DIFFERENCES_PUSH_JOB),
        record(s, byAutomation(s, { commit: at }), basket(s, { passages: [requirement(s, '2.2', { read: REQUIREMENTS() })], code: [code(s, { commit: at, value: '45 days' })] })),
        write(s.design, DESIGN('60 days')),
        write(s.requirements, REQUIREMENTS('60 days')),
        decide(s, P.editor, { answer: 'text_wrong' }),
      ])
      expect(all.flatMap((r) => (r.status === 'rejected' ? [String(r.reason)] : []))).toEqual([])
      await follow()
      expect((await list(s)).map((d) => [d.state, d.places.map((p) => p.value)])).toEqual([['gone', ['60 days', '60 days', '60 days']]])
    }
  })
})

// ── who may see what ────────────────────────────────────────────────────────

describe('readers', () => {
  test('another organisation finds nothing, on every route', async () => {
    const s = await withBasket()
    const calls = [['GET', ''], ['GET', '/counts'], ['GET', '/1'], ['POST', '/1/decide', { answer: 'code_wrong' }], ['POST', '/1/hand-over', { userId: null }], ['POST', '/1/reopen']] as const
    for (const [method, rest, body] of calls) {
      const res = await app.call(P.outsider, method, path(s, rest), body)
      expect([rest, ...failure(res)]).toEqual([rest, 404, 'not_found'])
      expect(JSON.stringify(res.body)).not.toContain('basket')
      // the same project under their own organisation
      const own = await app.call(P.outsider, method, path(s, rest).replace(A, (await w.t.admin`select org_id from memberships where user_id = ${P.outsider.userId} limit 1`)[0].org_id), body)
      expect([rest, own.status]).toEqual([rest, 404])
    }
    expect(await steps(s)).toEqual(['found'])
  })

  test('who may not open the repository reads that it is in the code, without the extract', async () => {
    const s = await withBasket()
    await decide(s, P.editor, { answer: 'code_wrong' })
    const fixed = await push(s, { [s.file]: CODE(90) })
    const setting = (is: boolean) => app.call(P.owner, 'PUT', `${org()}/git/settings`, { agentReadsPersonAccess: is })
    const found = async (words: string) => (await app.call(P.owner, 'GET', path(s, `/overview?show=all&q=${encodeURIComponent(words)}`))).body.matching
    expect((await setting(true)).status).toBe(200)
    try {
      for (const d of [await one(s), (await list(s))[0]!]) {
        expect(d.places[2]).toEqual({ kind: 'code', position: 3, readable: false, says: null, value: null, gone: false, document: null, anchor: null, heading: null, code: null, since: null, by: null, agreed: null })
        expect(d).toMatchObject({ question: 'How long is a basket kept?', opinion: { side: 'text', reason: null }, pullRequest: { number: 214, title: null, url: null }, ended: { commit: null, commitUrl: null } })
        expect(d.places[0]).toMatchObject({ readable: true, says: 'The shop SHALL keep a saved basket for 90 days.' })
        const words = JSON.stringify(d)
        for (const hidden of ['KEEP_DAYS', s.file, fixed, s.commit, 'Smaller basket table', 'too much space']) expect([hidden, words.includes(hidden)]).toEqual([hidden, false])
      }
      // nor in the list, which says when a check looked, not at which commit (DFT-6)
      const short = await app.call(P.owner, 'GET', path(s, '/overview?show=all'))
      expect(short.body.items[0].sides.at(-1)).toEqual({ kind: 'code', readable: false, value: null, document: null, anchor: null, heading: null })
      expect(short.body.checked).toEqual({ at: expect.any(String), commit: null, commitUrl: null, repository: null, pullRequest: null })
      const words = JSON.stringify(short.body)
      for (const hidden of ['KEEP_DAYS', '60 days', s.file, fixed, s.commit, 'octo-org', 'Smaller basket table']) expect([hidden, words.includes(hidden)]).toEqual([hidden, false])
      // and a search does not tell them what it says
      expect([await found('KEEP_DAYS'), await found(s.file), await found('saved basket for 90')]).toEqual([0, 0, 1])
    } finally {
      await setting(false)
    }
    expect([await found('KEEP_DAYS'), await found(s.file)]).toEqual([1, 1])
    expect((await one(s)).places[2]).toMatchObject({ readable: true, says: 'const KEEP_DAYS = 90' })
    expect((await app.call(P.owner, 'GET', path(s, '/overview?show=all'))).body.checked).toMatchObject({ commit: expect.any(String), repository: 'octo-org/shop' })
  })

  test('who asked and decided is in their own export, with their words', async () => {
    const s = await withBasket()
    await decide(s, P.owner, { answer: 'asked', userId: P.editor.userId, words: 'You wrote it.' })
    await decide(s, P.editor, { answer: 'text_wrong', reason: 'It costs too much.' })
    const files: Record<string, Array<Record<string, unknown>>> = {}
    const ctx = (who: Person) => ({ userId: who.userId, db: w.t.db, archive: { addRedactedJson: (name: string, value: never) => void (files[name] = value) }, count: () => {} }) as unknown as ExportPartContext
    const mine = async (who: Person) => {
      await differencesPart(ctx(who))
      return files['differences.json']!.filter((r) => r.projectId === s.projectId).map((r) => [r.step, r.words])
    }
    expect(await mine(P.editor)).toEqual([['decided', 'It costs too much.']])
    expect(await mine(P.owner)).toEqual([['asked', 'You wrote it.']])
    expect(await mine(P.outsider)).toEqual([])
  })

  test('what somebody who leaves looked after can be passed on', async () => {
    const s = await withBasket()
    await handOver(s, P.owner, P.editor.userId)
    const res = await app.call(P.owner, 'GET', `${org()}/spec-projects/${s.projectId}/handover/${P.editor.userId}`)
    expect([res.status, JSON.stringify(res.body).includes('"kind":"difference"')]).toEqual([200, true])
  })

  test('while the switch is off every route answers 403, and nothing is lost', async () => {
    const s = await withBasket()
    for (const rest of ['', '/counts', '/1']) expect(failure(await off.call(P.viewer, 'GET', path(s, rest)))).toEqual([403, 'feature_disabled'])
    for (const [rest, body] of [['/1/decide', { answer: 'code_wrong' }], ['/1/hand-over', { userId: null }], ['/1/reopen', undefined]] as const) expect(failure(await off.call(P.owner, 'POST', path(s, rest), body))).toEqual([403, 'feature_disabled'])
    expect((await one(s)).state).toBe('open')
  })
})

// ── a large project ─────────────────────────────────────────────────────────

test('a list of 1,000 with every filter, the counts and one more check are quick', async () => {
  const s = await withBasket()
  await w.t.admin`
    insert into drift_differences (id, org_id, project_id, number, question, state, sides, since, responsible_user_id, pr_repository_id, pr_number, decided_at, decide_reason, ended_at, ended_why, created_at, updated_at)
    select gen_random_uuid(), ${A}, ${s.projectId}, i, 'Which number is right? ' || i, st, '{requirement,code}', now() - i * interval '1 minute', ${P.owner.userId}, ${git.github}, i, case when st in ('code_wrong', 'text_wrong', 'not_a_difference') then now() end,
      case when st = 'not_a_difference' then 'Only an example' end, case when st = 'gone' then now() end, case when st = 'gone' then 'agree' end, now(), now()
    from (select i, (array['open', 'open', 'open', 'code_wrong', 'text_wrong', 'not_a_difference', 'gone'])[1 + i % 7] as st from generate_series(2, 1000) as i) x`
  await w.t.admin`
    insert into drift_difference_places (org_id, project_id, difference_id, position, kind, document_id, anchor, anchor_text, says, value)
    select d.org_id, d.project_id, d.id, 1, 'requirement', ${s.requirements}, '9.' || d.number, 'A rule', 'It takes 90 days.', '90 days' from drift_differences d where d.project_id = ${s.projectId} and d.number > 1`
  await w.t.admin`
    insert into drift_difference_places (org_id, project_id, difference_id, position, kind, repository_id, commit_sha, path, line_from, line_to, names, shapes, says, value)
    select d.org_id, d.project_id, d.id, 2, 'code', ${git.github}, ${s.commit}, 'src/file-' || d.number || '.ts', 1, 1, array['name_' || d.number], '{}', 'const NAME = 60', '60 days' from drift_differences d where d.project_id = ${s.projectId} and d.number > 1`
  await w.t.admin`analyze drift_differences`
  await w.t.admin`analyze drift_difference_places`
  expect((await counts(s, P.owner)).waiting + (await counts(s)).decided + (await counts(s)).gone).toBe(1000)
  const queries = ['', 'state=all', 'mine=true', 'state=decided', 'state=gone', 'state=all&limit=100', `documentId=${s.design}`, `documentId=${s.requirements}&mine=true`, `repositoryId=${git.github}`, 'state=all&pullRequest=700']
  const slowest: Record<string, number> = {}
  for (const query of [...queries, '/counts']) {
    const times: number[] = []
    for (let i = 0; i < 9; i++) {
      const start = performance.now()
      const res = await app.call(P.owner, 'GET', path(s, query.startsWith('/') ? query : `?${query}`))
      times.push(performance.now() - start)
      expect(res.status).toBe(200)
    }
    slowest[query || 'waiting'] = Math.round(times.sort((a, b) => a - b)[4]!)
  }
  console.log('median ms of 9 with 1,000 differences:', JSON.stringify(slowest))
  for (const [query, ms] of Object.entries(slowest)) expect([query, ms < 100 * (process.env.CI ? 5 : 1)]).toEqual([query, true])
  const start = performance.now()
  expect((await record(s, byAutomation(s), basket(s))).map((r) => r.is)).toEqual(['known'])
  expect(performance.now() - start).toBeLessThan(2000)
})
