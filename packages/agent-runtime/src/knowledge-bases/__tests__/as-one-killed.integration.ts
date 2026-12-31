/** The known questions of six knowledge bases that are searched as one, while the programs that ask them are killed at a random moment 50 times (KNW-8): each is measured once, and none is lost. */
import { expect, test } from 'bun:test'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { asOneIn } from './as-one.ts'
import { ADA, AREA, basesWorld, EDDIE, RULES } from './world.ts'

const NAMES = ['refunds', 'shops', 'travel', 'parking', 'meals', 'badges']
const [EACH, KILLS] = [70, 50]
const label = 'service'

test(`${NAMES.length * EACH} questions in six bases as one, and ${KILLS} kills: nothing is measured twice, and nothing is lost`, async () => {
  const models = madeUpModels(madeUpVectorModel({ scale: { from: 0.3, to: 0.95, alike: 0.9 }, least: null }))
  const w = await basesWorld({ models })
  const one = asOneIn({ store: w.t.store, clock: w.clock, models })
  const program = async () => {
    const made = Bun.spawn([process.execPath, '--no-env-file', `${import.meta.dir}/measurer-program.ts`], { env: { ...process.env, MEASURER: JSON.stringify({ url: w.t.ownerUrl, folder: w.t.folder, heldMs: 400, quietMs: 3_600_000, slowMs: 60 }) }, stdout: 'pipe', stderr: 'inherit' })
    await made.stdout.getReader().read()
    return made
  }
  let programs: Array<Awaited<ReturnType<typeof program>>> = []
  try {
    for (const name of NAMES) {
      await w.bases.make(AREA, ADA, { id: name, ...RULES, title: `About ${name}`, about: `What we say about ${name}.`, labels: [label] })
      await w.bases.change(AREA, ADA, name, { put: [{ key: 'rule', text: `The lantern of the ${name} hangs at the door.` }] })
    }
    await w.read()
    await w.indexer.round(AREA, new AbortController().signal)
    await w.read()
    for (const name of NAMES) {
      const asked = Array.from({ length: EACH }, (_, at) => ({ question: `Question ${at} about the ${name}?`, right: [{ document: 'rule', text: null }] }))
      expect((await w.questions.addMany(AREA, EDDIE, name, asked, { isTry: false })).problems).toEqual([])
    }
    const { id, total } = await one.measurements.start(AREA, EDDIE, { label })
    expect(total).toBe(NAMES.length * EACH)
    const count = async () => ((await w.sql`select count(*)::int as n from knowledge_group_measured where asked is not null`)[0] as { n: number }).n
    const stateOf = async () => (await one.measurements.questions(AREA, EDDIE, id, { limit: 1 })).measurement.state

    programs = await Promise.all([program(), program()])
    let all = await count()
    for (let kills = 0; kills < KILLS; kills++) {
      // something is done before each kill, and something is left for the next one
      for (const until = performance.now() + 1_500; (await count()) < all + 3 && performance.now() < until; ) await Bun.sleep(1)
      await Bun.sleep(Math.random() * 20)
      const killed = programs.shift()!
      killed.kill('SIGKILL')
      await killed.exited
      all = await count()
      programs.push(await program())
    }
    expect([await stateOf(), all < total]).toEqual(['open', true])
    for (const until = performance.now() + 60_000; (await stateOf()) === 'open' && performance.now() < until; ) await Bun.sleep(50)

    const { measurement, questions } = await one.measurements.questions(AREA, EDDIE, id, { limit: 500 })
    expect(measurement).toMatchObject({ state: 'done', total, numbers: { asked: total, right: total } })
    expect([new Set(questions.map((question) => question.id)).size, questions.filter(({ found }) => found === null).length]).toEqual([total, 0])
    expect((await w.sql`select count(*)::int as n from area_events where type = 'bases.measured'`)[0]).toEqual({ n: 1 })
  } finally {
    for (const made of programs) made.kill('SIGKILL')
    await w.drop()
  }
}, 170_000)
