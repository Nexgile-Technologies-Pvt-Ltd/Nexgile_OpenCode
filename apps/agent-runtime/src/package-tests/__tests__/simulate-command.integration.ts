/** `simulate` of the Runtime itself (QUA-4): what another program reads that starts it, and what a round is after its program was killed. */
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { packPackage } from '@nexgile/agent-spec/release'
import type { RoundOrder } from '@nexgile/agent-spec/simulate'
import { readSimulateCommand, simulateCommand, type SimulateLine } from '../../simulate-command.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { helpdeskFiles, HELPS, settingsFor, WISHES, withAgent } from './round-world.ts'

setDefaultTimeout(120_000)

let world: BenchWorld
const put = (name: string, content: string | Uint8Array) => writeFileSync(join(world.installation.folder, name), content)
const ROUND: RoundOrder = { users: ['ready:impatient', 'ready:angry'], wishes: Object.keys(WISHES), turns: 8, usd: '5', atOnce: 4, seed: 3 }

beforeAll(async () => {
  world = await startBenchWorld()
  const packed = packPackage(helpdeskFiles())
  if (!packed.ok) throw new Error(packed.problems[0]!.message)
  put('helpdesk.tar.gz', packed.archive)
}, 120_000)
afterAll(() => world?.stop())
beforeEach(() => {
  Object.assign(world.model, { script: withAgent(HELPS), refuses: null })
  put('round.json', JSON.stringify(ROUND))
})

async function call(args: string[], signal = new AbortController().signal, onLine: (line: SimulateLine) => void = () => {}) {
  const lines: SimulateLine[] = []
  const errors: string[] = []
  const out = (text: string) => {
    lines.push(JSON.parse(text) as SimulateLine)
    onLine(lines.at(-1)!)
  }
  const code = await simulateCommand(readSimulateCommand(args)!, settingsFor(world), { out, err: (text) => errors.push(text) }, world.installation.env, signal)
  return { code, errors: errors.filter((text) => !text.startsWith('{')), lines, talks: lines.flatMap((line) => ('talk' in line ? [line.talk] : [])) }
}
const ALL = ['--package', 'helpdesk.tar.gz', '--round', 'round.json']

test('what it is going to cost comes first, each conversation when it is over, and the end last: 0 when all are good', async () => {
  const { code, errors, lines, talks } = await call(ALL)
  expect([code, errors]).toEqual([0, []])
  expect(lines[0]).toEqual({ expected: { usd: expect.stringMatching(/^0\.\d+$/) } })
  expect(talks.map(({ place }) => place).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7])
  const end = lines.at(-1) as Extract<SimulateLine, { end: unknown }>
  expect(end.end).toMatchObject({ end: 'all', common: null })
  // what was spent only grows, and is right at the end
  const spent = lines.flatMap((line) => ('spentUsd' in line ? [Number(line.spentUsd)] : []))
  expect(spent).toEqual(spent.toSorted((a, b) => a - b))
  expect(String(spent.at(-1))).toBe(String(Number(end.end.costUsd)))
  expect(await world.worldsOpen()).toBe(0)
})

test('one that is not good gives 1, and so does a round whose money is used up', async () => {
  world.model.script = withAgent(() => ({ says: 'I do not know.' }))
  expect((await call(ALL)).code).toBe(1)
  world.model.script = withAgent(HELPS)
  put('round.json', JSON.stringify({ ...ROUND, usd: '0.02' }))
  const short = await call(ALL)
  expect([short.code, (short.lines.at(-1) as Extract<SimulateLine, { end: unknown }>).end.end]).toEqual([1, 'money'])
})

test('whoever stops it gets 130 and no end, and nothing stays open', async () => {
  const stop = new AbortController()
  const { code, lines, talks } = await call(ALL, stop.signal, (line) => void ('talk' in line && stop.abort(new Error('Stopped'))))
  expect([code, talks.length >= 1, lines.some((line) => 'end' in line), await world.worldsOpen()]).toEqual([130, true, false, 0])
})

describe('what it cannot begin with ends with 2 and a sentence', () => {
  const says = async (round: unknown) => {
    put('round.json', typeof round === 'string' ? round : JSON.stringify(round))
    const { code, errors, talks } = await call(ALL)
    expect([code, talks]).toEqual([2, []])
    return errors.join()
  }
  test('the round', async () => {
    expect(await says('{')).toBe('round.json: is no JSON')
    expect(await says({ ...ROUND, turns: 0 })).toContain('round.json: turns: ')
    expect(await says({ ...ROUND, usd: '0' })).toBe('round.json: usd: More than 0 and at most 500.')
    expect(await says({ ...ROUND, users: ['ready:impatient', 'ready:impatient'] })).toBe('round.json: users: A user stands here twice.')
    expect(await says({ ...ROUND, users: ['../x'] })).toContain('round.json: users.0: ')
    expect(await says({ ...ROUND, wishes: ['nothing'] })).toBe('There is no wish "nothing" in this package.')
    rmSync(join(world.installation.folder, 'round.json'))
    expect((await call(ALL)).errors).toEqual(['round.json: cannot be read (ENOENT)'])
    expect((await call(['--package', 'gone.tar.gz', '--round', 'round.json'])).errors).toEqual(['gone.tar.gz: cannot be read (ENOENT)'])
  })
  test('the command', () => {
    for (const args of [[], ['--package', 'x'], ['--round', 'x'], ['--package', 'x', '--round', ''], ['--package', 'x', '--round', 'y', '--minutes', '0'], ['--package', 'x', '--round', 'y', '--models-on-input'], ['--package', 'x', '--round', 'y', 'z']]) expect(readSimulateCommand(args)).toBeNull()
    expect(readSimulateCommand(['--package', 'x', '--round', 'y', '--area', 'finance', '--models-on-input', '--minutes', '5'])).toEqual({ package: 'x', round: 'y', area: 'finance', modelsOnInput: true, longestMs: 300_000 })
  })
})
