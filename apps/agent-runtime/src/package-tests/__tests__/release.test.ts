/** One release for all tests of a package, and what each test adds when its area opens it. */
import { describe, expect, test } from 'bun:test'
import { verifyRelease } from '@nexgile/agent-spec/release'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { TestReleases, throwawayKey } from '../release.ts'
import { exampleWith } from './bench-world.ts'

const REFUND = exampleWith('refund')
const key = await throwawayKey()
const releases = new TestReleases(key)
const alone = (part: Partial<PackageTest>): PackageTest => ({ id: 'alone', title: 'One part alone', input: {}, expect: {}, ...part }) as PackageTest
const [WORKFLOW, AGENT, RULE, ACTION] = [alone({ workflow: 'refund' }), alone({ agent: 'letter-reader' }), alone({ rule: 'refund-allowed' }), alone({ action: 'book-refund' })]

async function installed(archive: Uint8Array): Promise<AgentPackage> {
  const read = await verifyRelease(archive, { keys: [key.trust], test_report: 'optional' })
  if (!read.ok) throw new Error(read.message)
  return read.package.model
}
const startsOf = (pkg: AgentPackage) => Object.values(pkg.workflows).flatMap(({ id, triggers }) => triggers.map((one) => `${id}/${one.id}`))

describe('the release of the tests', () => {
  test('is the same one for a workflow, an agent, a rule and an action', async () => {
    const archives = (await Promise.all([WORKFLOW, AGENT, RULE, ACTION, WORKFLOW].map((one) => releases.of(REFUND, one)))).map(({ archive }) => archive)
    expect(new Set(archives).size).toBe(1)
  })

  test('is the package itself, in which nothing starts by itself, and without its tests', async () => {
    const pkg = await installed((await releases.of(REFUND, WORKFLOW)).archive)
    expect(startsOf(REFUND).length).toBeGreaterThan(0)
    expect(startsOf(pkg)).toEqual([])
    const plain = Object.fromEntries(Object.entries(REFUND.workflows).map(([id, workflow]) => [id, { ...workflow, triggers: [] }]))
    expect(pkg).toEqual({ ...REFUND, workflows: plain, tests: {} })
  })

  test('is another one for another package', async () => {
    const other = exampleWith('refund', ['agent-package.yaml', 'version: "1.0.0"', 'version: "1.0.1"'])
    const [one, two] = await Promise.all([releases.of(REFUND, WORKFLOW), releases.of(other, WORKFLOW)])
    expect((await installed(two.archive)).manifest.version).toBe('1.0.1')
    expect(two.archive).not.toBe(one.archive)
  })
})

describe('what a test adds', () => {
  test('is one start by a person, of what it tests, and nothing else', async () => {
    for (const one of [WORKFLOW, AGENT, RULE, ACTION]) {
      const { archive, workflow, inTest } = await releases.of(REFUND, one)
      const pkg = await installed(archive)
      const added = inTest(pkg)
      expect(startsOf(added)).toEqual([`${workflow}/test`])
      const { [workflow]: tested, ...others } = added.workflows
      const { [workflow]: before, ...same } = pkg.workflows
      expect(others).toEqual(same)
      if (before) expect(tested).toEqual({ ...before, triggers: tested!.triggers })
      else expect(tested!.steps).toHaveLength(1)
      // only an action needs a policy more: no policy of the package can name its workflow
      expect(Object.keys(added.policies).filter((id) => added.policies[id] !== pkg.policies[id])).toEqual(one === ACTION ? [workflow] : [])
      expect(startsOf(pkg)).toEqual([])
    }
  })

  test('is made once for all tests of the same part', async () => {
    const pkg = await installed((await releases.of(REFUND, RULE)).archive)
    const [one, two, other] = [await releases.of(REFUND, RULE), await releases.of(REFUND, { ...RULE, id: 'second' }), await releases.of(REFUND, AGENT)].map(({ inTest }) => inTest(pkg))
    expect(two).toBe(one!)
    expect(other).not.toBe(one!)
  })

  test('has a place in a package with 100 workflows, which can have no more', async () => {
    const { refund } = REFUND.workflows
    const names = Array.from({ length: 100 - Object.keys(REFUND.workflows).length }, (_, number) => `copy-${number}`)
    const full: AgentPackage = { ...REFUND, workflows: { ...REFUND.workflows, ...Object.fromEntries(names.map((id) => [id, { ...refund!, id }])) } }
    const { archive, workflow, inTest } = await releases.of(full, RULE)
    const added = inTest(await installed(archive))
    expect(Object.keys(added.workflows)).toHaveLength(101)
    expect(startsOf(added)).toEqual([`${workflow}/test`])
  })
})
