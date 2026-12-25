/** A team of five whose program stops at a step and goes on (TMS-1): for every step the end is the same as without a stop. */
import { expect, test } from 'bun:test'
import { MemoryGateway, MemoryWorkflows } from '../../testing/index.ts'
import { creditPackage, GOOD, happened, INPUT, MadeUpShop, modelOf, TEXT } from './credit.ts'

const PACKAGE = creditPackage()

async function leaveIt({ questions }: MemoryWorkflows): Promise<boolean> {
  const open = questions.asked.find(({ state }) => state === 'open')
  if (open) await questions.answer({ areaId: 'finance', questionId: open.questionId, person: 'lea', answer: { limit: 'leave' } })
  return open !== undefined
}

async function played(stop?: { step: number; place: 'after' | 'during' }) {
  const shop = new MadeUpShop()
  const models = modelOf(PACKAGE, GOOD, { prices: { input: '10', output: '20' } })
  const workflows = new MemoryWorkflows(PACKAGE, { models, gateway: new MemoryGateway({ reads: shop.reads, actions: shop.actions }) })
  const first = stop ? workflows.engine.stopAt(stop.step, stop.place) : workflows.engine
  const { result, output, problem } = await workflows.run('credit', INPUT, leaveIt)
  const kept = await workflows.record.read({ areaId: 'finance', runId: 'run-credit', after: 0, limit: 500 })
  return { wasStopped: workflows.engine !== first, calls: models.requests.length, end: { result, output, problem, notes: shop.notes, happened: happened(kept) } }
}

for (const place of ['after', 'during'] as const) {
  test(`${place} each step`, async () => {
    const whole = await played()
    expect(whole.end).toMatchObject({ result: 'done', notes: [TEXT] })
    let steps = 0
    for (;;) {
      const { wasStopped, end, calls } = await played({ step: steps + 1, place })
      if (!wasStopped) break
      steps++
      expect({ step: steps, ...end }).toEqual({ step: steps, ...whole.end })
      // what is kept is not asked again: at most the calls that were at work, one for each of the three helpers side by side
      expect(calls - whole.calls).toBeLessThanOrEqual(3)
    }
    // five agents with twelve calls of models, five of tools and four of helpers
    expect(steps).toBeGreaterThan(40)
  }, 60_000)
}
