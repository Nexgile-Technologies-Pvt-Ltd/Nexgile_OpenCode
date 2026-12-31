/**
 * Known questions are asked and drafted while the programs that do it are killed at a random moment 50 times (KBS-5): each question is measured once in
 * each way, none is lost, no draft is there twice, and the owner hears once that the base finds less than before.
 */
import { expect, test } from 'bun:test'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { ADA, AREA, basesWorld, EDDIE, RULES } from './world.ts'

const DOCUMENTS = 100
const KILLS = 50

test(`${DOCUMENTS * 2} known questions and ${KILLS} kills: nothing is measured twice, and nothing is lost`, async () => {
  const w = await basesWorld({ models: madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null })) })
  const program = async () => {
    const one = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/measurer-program.ts`], { env: { ...process.env, MEASURER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: 400, quietMs: 1 }) }, stdout: 'pipe', stderr: 'inherit' })
    await one.stdout.getReader().read()
    return one
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    await w.bases.make(AREA, ADA, { id: 'rules', ...RULES })
    /** A word that stands in one document alone, and that no other one begins like. */
    const word = (at: number) => `${'bcdfghjklmnpqrs'[Math.floor(at / 15)]}${'aeiouaeiouaeiou'[at % 15]}${'bcdfghjklmnpqrs'[at % 15]}elon`
    await w.bases.change(AREA, EDDIE, 'rules', { put: Array.from({ length: DOCUMENTS }, (_, at) => ({ key: `doc-${at}`, text: `# The rule ${word(at)}\n\nWhat the house says about the refund of ${word(at)}, and until when a guest has to say so at the desk of the house.` })) })
    await w.read()
    await w.indexer.round(AREA, new AbortController().signal)
    await w.read()
    const added = await w.questions.addMany(AREA, EDDIE, 'rules', Array.from({ length: DOCUMENTS }, (_, at) => [{ question: `When does ${word(at)} apply?`, right: [{ document: `doc-${at}`, text: null }] }, { question: `And the reimbursement (${at})?`, right: [{ document: `doc-${at}`, text: null }] }]).flat(), { isTry: false })
    expect(added).toEqual({ added: 2 * DOCUMENTS, problems: [] })
    await w.questions.draft(AREA, EDDIE, 'rules', 80)

    const count = async () => ((await w.sql`select (select count(*)::int from knowledge_measured) + (select count(*)::int from knowledge_questions where state = 'draft') as n`)[0] as { n: number }).n
    const isOpen = async () => (await w.sql`select 1 from knowledge_measurements where state = 'open' union all select 1 from knowledge_drafting where ended_at is null`).length > 0
    const over = async () => {
      for (const until = performance.now() + 30_000; (await isOpen()) && performance.now() < until; ) await Bun.sleep(20)
      expect(await isOpen()).toBe(false)
    }
    programs = await Promise.all([program(), program()])
    let all = await count()
    for (let kills = 0; kills < KILLS; kills++) {
      // in the middle of the way the settings get worse, and somebody measures it once more
      if (kills === KILLS / 2) {
        await over()
        await w.searching.set(AREA, EDDIE, 'rules', { by: 'words', least: 0.9 })
        await w.measurements.start(AREA, EDDIE, 'rules')
        all = await count()
      }
      // something is done before each kill, and something is left for the next one
      for (const until = performance.now() + 1_000; (await count()) < all + 5 && performance.now() < until; ) await Bun.sleep(1)
      await Bun.sleep(Math.random() * 20)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      all = await count()
      programs.push(await program())
    }
    await over()

    const { newest, worse } = await w.measurements.now(AREA, EDDIE, 'rules')
    const both = await Promise.all([1, 2].map((number) => w.measurements.get(AREA, EDDIE, 'rules', number)))
    expect(both.map(({ number, state, why, done, total, version }) => ({ number, state, why, done, total, version }))).toEqual([
      { number: 1, state: 'done', why: 'changed', done: 600, total: 600, version: 1 }, { number: 2, state: 'done', why: 'asked', done: 400, total: 400, version: 2 },
    ])
    expect(await w.measurements.list(AREA, EDDIE, 'rules')).toHaveLength(2)
    expect(newest!.ways[0]!.numbers.counted).toBe(2 * DOCUMENTS)
    expect(worse).toMatchObject({ number: 2, lost: expect.any(Number) as never, won: 0 })
    const [rest] = (await w.sql`
      select (select count(*)::int from knowledge_measured) as rows, (select count(distinct (number, way, question_id))::int from knowledge_measured) as different, (select count(*)::int from notices) as notices,
        (select count(*)::int from area_events where type = 'base.measured') as events, (select count(*)::int from knowledge_questions where state = 'draft') as drafts,
        (select count(distinct m.name)::int from knowledge_marks m join knowledge_questions q on q.area_id = m.area_id and q.id = m.question_id where q.state = 'draft') as drafted, (select written from knowledge_drafting) as written, (select why from knowledge_drafting) as why`) as unknown[]
    expect(rest).toEqual({ rows: 1000, different: 1000, notices: 1, events: 2, drafts: 80, drafted: 80, written: 80, why: null })
  } finally {
    for (const one of programs) one.kill('SIGKILL')
    await w.drop()
  }
}, 240_000)
