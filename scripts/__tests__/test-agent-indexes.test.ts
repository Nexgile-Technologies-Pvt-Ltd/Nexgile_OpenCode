/** The programs of `bun run test:indexes` and the stores that their tests know are the same ones (KBS-7, #2000). */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { FACT_TESTS, NAMES, PROGRAMS, WITH_BASE, WITH_FACTS } from '../test-agent-indexes.ts'

const root = join(import.meta.dir, '../..')
const read = (path: string): Promise<string> => Bun.file(join(root, path)).text()
const names = Object.keys(PROGRAMS).sort()

describe('the programs in which a company keeps an index', () => {
  test('each one is known to the tests that it has to pass', async () => {
    const tests = await read('packages/agent-runtime/src/connectors/company-index/__tests__/programs.integration.ts')
    const known = [...tests.slice(tests.indexOf('const ABOUT'), tests.indexOf('const PROGRAMS')).matchAll(/^ {2}(?:\{|  )\s*store: '([a-z0-9-]+)'/gm)].map(([, store]) => store!)
    expect(known.sort()).toEqual(names)
  })
  test('each image is the one that was tried, and not whatever has its name today', () => {
    for (const [name, { image, others = {} }] of Object.entries(PROGRAMS)) for (const one of [image, ...Object.values(others)]) expect([name, one]).toEqual([name, expect.stringMatching(/@sha256:[0-9a-f]{64}$/)])
  })
  test('each night tries every one of them, and those that write the most parts, too', async () => {
    const { on, jobs } = Bun.YAML.parse(await read('.github/workflows/agent-indexes.yml')) as { on: { schedule: Array<{ cron: string }> }; jobs: Record<string, { strategy: { matrix: Record<string, string[]> }; steps: Array<{ run?: string }> }> }
    // every night, and not once in a month
    expect(on.schedule.map(({ cron }) => cron.split(' ').slice(2))).toEqual([['*', '*', '*']])
    expect(jobs.passes!.strategy.matrix.program!.toSorted()).toEqual(NAMES.toSorted())
    // those with so many parts are the ones in which a whole knowledge base is kept, and each night does that too
    expect(jobs.many!.strategy.matrix.program!.toSorted()).toEqual(WITH_BASE.toSorted())
    for (const name of WITH_BASE) expect(NAMES).toContain(name)
    expect(jobs.many!.steps.flatMap(({ run }) => (run?.startsWith('bun run test:indexes') ? [run] : []))).toEqual(['bun run test:indexes ${{ matrix.program }} --parts 100000', 'bun run test:indexes ${{ matrix.program }} --base'])
  })
  test('each night the facts of a knowledge base lie in the real Neo4j, in each of its versions, and every test that can use it does', async () => {
    const { jobs } = Bun.YAML.parse(await read('.github/workflows/agent-indexes.yml')) as { jobs: Record<string, { strategy: { matrix: Record<string, string[]> }; steps: Array<{ run?: string }> }> }
    expect(jobs.facts!.strategy.matrix.program!.toSorted()).toEqual(WITH_FACTS.toSorted())
    expect(NAMES.filter((name) => name.startsWith('neo4j')).toSorted()).toEqual(WITH_FACTS.toSorted())
    expect(jobs.facts!.steps.at(-1)!.run).toBe('bun run test:indexes ${{ matrix.program }} --facts')
    const folder = 'packages/agent-runtime/src/knowledge-facts'
    const able = await Promise.all([...new Bun.Glob('**/*.{test,integration}.ts').scanSync(join(root, folder))].map(async (file) => ((await read(`${folder}/${file}`)).match(/NEXGILE_FACTS_NEO4J|'in Neo4j'|FACT_PLACES/) ? [file.replaceAll('\\', '/').replace(/\.ts$/, '')] : [])))
    expect(able.flat().toSorted()).toEqual(FACT_TESTS.toSorted())
  })
})
