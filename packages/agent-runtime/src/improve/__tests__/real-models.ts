/**
 * Does a real model put together what went wrong as a person would, and are its names clear without a case (QUA-5)? It gets what people said to the 46 answers of ./marked.ts.
 * It costs money: two or three questions with two thousand tokens each.
 *
 *     TEST_DATABASE_URL=postgres://… bun packages/agent-runtime/src/improve/__tests__/real-models.ts models.yaml
 *
 * What stands in the file: ../../models/__tests__/asked-models.ts. It ends with 1 when fewer than eight of ten pairs that belong together are together, or fewer than nine of ten that
 * are together belong together: two groups for one mistake cost a second look, and one group for two mistakes gives a change that repairs neither.
 */
import { SQL } from 'bun'
import { createContentChecks, DEFAULT_CONTENT_POLICY, MemoryHiddenValues, processMeaningFinder } from '../../content-checks/index.ts'
import type { ModelClient } from '../../contracts/index.ts'
import { askedModels } from '../../models/__tests__/asked-models.ts'
import { listCasesOfGroup } from '../../store/index.ts'
import { addTestRelease, createTestStore } from '../../store/testing/index.ts'
import { WrongGroupsDesk } from '../groups.ts'
import { MARKED } from './marked.ts'
import { saidNoIn } from './said-no.ts'

const [file] = process.argv.slice(2)
if (!file) {
  console.error('bun packages/agent-runtime/src/improve/__tests__/real-models.ts <file with connections and models>')
  process.exit(2)
}

const now = new Date('2026-12-28T09:00:00Z')
const all = Object.entries(MARKED).flatMap(([topic, texts]) => texts.map((text) => ({ topic: topic === 'alone' ? text : topic, text })))
// mixed, so that nothing but the words says what belongs together
const mixed = all.map((one, at) => ({ one, at: (at * 17) % all.length })).sort((a, b) => a.at - b.at).map(({ one }) => one)
const pairs = <T>(some: readonly T[]): Array<[T, T]> => some.flatMap((a, at) => some.slice(at + 1).map((b): [T, T] => [a, b]))
let isEnough = true

for (const { name, client, used } of askedModels(file)) {
  const [t, meanings] = [await createTestStore(), processMeaningFinder()]
  const owner = new SQL(t.ownerUrl, { max: 1 })
  try {
    const release = await addTestRelease(t.store, 'finance', '1.7.0')
    const ids = await saidNoIn(owner, now, release, mixed.map(({ text }) => text))
    const of = new Map(ids.map((id, at) => [id, mixed[at]!]))
    const models: ModelClient = { highestCost: async () => ({ kind: 'cost', usd: '0.05', model: { connection: 'x', model: name, version: null } }) as never, call: (request, ...more) => client.call({ ...request, areaId: 'finance', role: 'main' }, ...more) }
    const desk = new WrongGroupsDesk({
      store: t.store, keys: { current: { id: 'k', key: new Uint8Array(32) }, others: [] } as never, clock: { now: () => now } as never, record: { each: async function* () {} } as never, models, meanings,
      content: createContentChecks({ values: new MemoryHiddenValues(), policyOf: () => DEFAULT_CONTENT_POLICY, meanings }), modelOf: () => name, policyOf: async () => ({ own: [], readable: [] }),
    })
    const report = await desk.look('finance', { package: 'refunds', days: 14, usd: '1', tests: [] }, { signal: AbortSignal.timeout(120_000) })
    console.log(`\n## ${name}\n\n${all.length} cases, ${report.groups.length} groups, ${report.alone} alone, ${report.waiting} waiting. ${used.calls} calls, ${used.costUsd.toFixed(4)} US dollars.\n`)
    const together: Array<[string, string]> = []
    for (const group of report.groups) {
      const rows = await t.store.inArea('finance', (tx) => listCasesOfGroup(tx, { package: 'refunds', group: group.id, limit: 100 }))
      const its = rows.map(({ runId }) => of.get(runId!)!)
      together.push(...pairs(its.map(({ topic }) => topic)))
      const topics = [...Map.groupBy(its, ({ topic }) => topic)].map(([topic, some]) => `${some.length} of ${topic in MARKED ? `${MARKED[topic]!.length} "${topic}"` : `1 "${topic}"`}`)
      console.log(`- **${group.name}** (${group.cause}): ${topics.join(', ')}`)
    }
    const right = together.filter(([a, b]) => a === b).length
    const wanted = Object.entries(MARKED).reduce((sum, [topic, { length }]) => sum + (topic === 'alone' ? 0 : (length * (length - 1)) / 2), 0)
    console.log(`\n${right} of ${wanted} pairs that belong together are together, and ${right} of ${together.length} that are together belong together.`)
    isEnough &&= right >= 0.8 * wanted && right >= 0.9 * together.length
  } finally {
    await owner.close()
    await t.drop()
    await meanings.close()
  }
}
process.exit(isEnough ? 0 : 1)
