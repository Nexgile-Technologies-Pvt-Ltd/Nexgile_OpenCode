/** The programs of `bun run test:indexes` and the stores that their tests know are the same ones (KBS-7, #2000). */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { NAMES, PROGRAMS } from '../test-agent-indexes.ts'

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
    const { on, jobs } = Bun.YAML.parse(await read('.github/workflows/agent-indexes.yml')) as { on: { schedule: Array<{ cron: string }> }; jobs: Record<string, { strategy: { matrix: Record<string, string[]> } }> }
    // every night, and not once in a month
    expect(on.schedule.map(({ cron }) => cron.split(' ').slice(2))).toEqual([['*', '*', '*']])
    expect(jobs.passes!.strategy.matrix.program!.toSorted()).toEqual(NAMES.toSorted())
    for (const name of jobs.many!.strategy.matrix.program!) expect(NAMES).toContain(name)
  })
})
