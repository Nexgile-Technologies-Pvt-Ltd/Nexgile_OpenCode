/** Which policies are asked: those of the release of the run, read once. */
import { expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { createPolicyDecider } from '../index.ts'
import { packageWith, question } from './world.ts'

const digest = (n: number) => String(n).padStart(64, '0')
const allows = (agent: string) => packageWith(`permit (principal == Agent::"${agent}", action, resource);`)

function decider(releases: Record<string, AgentPackage>) {
  const loads: string[] = []
  const { decide } = createPolicyDecider({ packages: { load: async (area, of) => (loads.push(`${area} ${Number(of)}`), releases[`${area} ${Number(of)}`] ?? null) } })
  return { loads, allowed: async (agent: string, release: number, areaId = 'finance') => (await decide(question(`agent:${agent}`, 'book-refund', {}, { areaId, releaseDigest: digest(release) }))).allowed }
}

test('each run is decided by the policies of its own release', async () => {
  const { allowed } = decider({ 'finance 1': allows('old'), 'finance 2': allows('new') })
  expect(await Promise.all([allowed('old', 1), allowed('new', 1), allowed('old', 2), allowed('new', 2)])).toEqual([true, false, false, true])
})

test('two of them in one process do not mix, also when their releases have the same digest', async () => {
  const [one, two] = [decider({ 'finance 1': allows('ada') }), decider({ 'finance 1': allows('ben') })]
  expect(await Promise.all([one.allowed('ada', 1), two.allowed('ben', 1), one.allowed('ben', 1), two.allowed('ada', 1)])).toEqual([true, true, false, false])
})

test('two areas with the same release each decide by what they run: a test of one action alone adds a policy for it', async () => {
  const { allowed } = decider({ 'finance 1': allows('ada'), 'sales 1': allows('ben') })
  expect(await Promise.all([allowed('ada', 1), allowed('ada', 1, 'sales'), allowed('ben', 1), allowed('ben', 1, 'sales')])).toEqual([true, false, false, true])
})

test('a release that the area does not have, or not any more, is an error and never a yes', async () => {
  const releases: Record<string, AgentPackage> = { 'finance 1': allows('ada') }
  const { allowed } = decider(releases)
  expect(await allowed('ada', 1)).toBe(true)
  await expect(allowed('ada', 1, 'sales')).rejects.toThrow('nobody knows its policies')
  delete releases['finance 1']
  await expect(allowed('ada', 1)).rejects.toThrow('nobody knows its policies')
})

test('policies that nobody can read are an error each time, and the others go on', async () => {
  const { allowed } = decider({ 'finance 1': packageWith('permit (principal, action, resource)'), 'finance 2': allows('ada') })
  for (let i = 0; i < 3; i++) {
    await expect(allowed('ada', 1)).rejects.toThrow('policies/refund.cedar cannot be read')
    expect(await allowed('ada', 2)).toBe(true)
  }
})

test('the policies of the 50 releases that were asked last stay read, those before them are read again', async () => {
  const reads: number[] = []
  const releases = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`finance ${i}`, { ...allows('ada'), get policies() { return reads.push(i), allows('ada').policies } }]))
  const { allowed } = decider(releases)
  const read = async (...which: number[]) => {
    reads.length = 0
    for (const i of which) expect(await allowed('ada', i)).toBe(true)
    return [...reads]
  }
  const first50 = Array.from({ length: 50 }, (_, i) => i)
  expect(await read(...first50)).toEqual(first50)
  expect(await read(...first50, 0)).toEqual([])
  // 1 is now the one that was not asked for longest
  expect(await read(50, 0, 2, 1)).toEqual([50, 1])
})

test('with 120 releases by turns each keeps its own policies, whichever were forgotten in between', async () => {
  const releases = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`finance ${i}`, i % 7 === 3 ? packageWith('broken') : allows(`a${i}`)]))
  const { allowed } = decider(releases)
  for (let round = 0; round < 3; round++) for (let i = 0; i < 120; i += round + 1) {
    if (i % 7 === 3) await expect(allowed(`a${i}`, i)).rejects.toThrow()
    else expect([i, await allowed(`a${i}`, i), await allowed(`a${i + 1}`, i)]).toEqual([i, true, false])
  }
})
