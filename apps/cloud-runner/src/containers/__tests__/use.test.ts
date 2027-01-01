import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runnerEventRejection, type RunnerEventData } from '@nexgile/platform-client/internal'
import type { ContainersStatus, WorkspaceMachineState } from '@nexgile/shared/protocol'
import type { RunnerEventEntry } from '../../events-outbox.ts'
import { ContainersUse } from '../use.ts'

const MINUTE = 60_000
let root: string
let told: RunnerEventEntry[]
let now: number
let state: WorkspaceMachineState
let why: string | null
let open: ContainersUse[]

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'use-'))
  told = []
  open = []
  now = Date.UTC(2026, 11, 31, 8)
  why = null
  state = { docker: { status: 'ready', memoryMb: 2048, diskGb: 8, diskBytes: 0, ports: [] }, packages: { status: 'ready', names: [], bytes: 0 } }
})
afterEach(() => {
  for (const use of open) use.shutdown()
  rmSync(root, { recursive: true, force: true })
})

const file = () => join(root, 'containers-use.json')
/** What a kill leaves: the file, and nothing that was only in memory. */
function start(): ContainersUse {
  const use = new ContainersUse({ file: file(), state: () => state, whyNot: () => why, tell: event => told.push(event), now: () => now })
  open.push(use)
  return use
}
const is = (status: ContainersStatus, memoryBytes?: number) => { state = { ...state, docker: { ...state.docker, status, ...(memoryBytes === undefined ? {} : { memoryBytes }) } } }
const pass = (use: ContainersUse, minutes: number) => {
  for (let i = 0; i < minutes; i++) {
    now += MINUTE
    use.look()
  }
}
const used = () => told.map(({ data }) => data as RunnerEventData<'containers.used'>)

describe('what Docker of a workspace used, for the platform', () => {
  it('says nothing while the organisation has no Docker in workspaces', () => {
    is('off')
    pass(start(), 60)
    expect(told).toEqual([])
  })

  it('tells the machine once, and again when it is news or a day old', () => {
    const use = start()
    use.look()
    expect(used()).toEqual([{ can: true, seconds: 0, memoryBytes: 0, diskBytes: 0, packages: 0, packagesBytes: 0 }])
    pass(use, 60)
    expect(told).toHaveLength(1)
    state.packages = { status: 'ready', names: ['jq'], bytes: 9_000 }
    use.look()
    expect(used().at(-1)).toMatchObject({ packages: 1, packagesBytes: 9_000 })
    why = 'This machine has another processor.'
    use.look()
    expect(used().at(-1)).toMatchObject({ can: false, reason: why })
    now += 24 * 60 * MINUTE
    use.look()
    expect(told).toHaveLength(4)
    start().look()
    expect(told).toHaveLength(4)
  })

  it('counts while Docker runs, every ten minutes and at its end, with the most memory of that time', () => {
    const use = start()
    use.look()
    is('starting')
    use.look()
    is('running', 100)
    use.look()
    pass(use, 5)
    is('running', 900)
    pass(use, 1)
    is('running', 300)
    pass(use, 4)
    expect(used().slice(1)).toEqual([expect.objectContaining({ seconds: 600, memoryBytes: 900 })])
    now += 20_000
    is('ready')
    state.docker.diskBytes = 5_000
    use.look()
    expect(used().at(-1)).toMatchObject({ seconds: 20, memoryBytes: 300, diskBytes: 5_000 })
    pass(use, 30)
    expect(told).toHaveLength(3)
    expect(new Set(told.map(({ id }) => id)).size).toBe(3)
    for (const event of told) expect(runnerEventRejection(event)).toBeNull()
  })

  it('loses the last minute at most when the runner is killed, and counts nothing twice', () => {
    const first = start()
    first.look()
    is('running')
    first.look()
    pass(first, 7)
    now += 40_000
    open = []
    is('ready')
    const second = start()
    expect(used().at(-1)).toMatchObject({ seconds: 7 * 60 })
    // Killed between the event and its note: the same id is told again, and the platform takes it once
    const kept = { id: told.at(-1)!.id, ran: 7 * MINUTE, memoryBytes: 0, said: 'x', saidAt: now }
    writeFileSync(file(), JSON.stringify(kept))
    start()
    expect(told.at(-1)!.id).toBe(kept.id)
    second.look()
    expect(told.filter(({ id }) => id !== kept.id).every(({ data }) => (data as { seconds: number }).seconds === 0)).toBe(true)
  })

  it('does not count the sleep of a machine, nor a clock that goes back', () => {
    const use = start()
    is('running')
    use.look()
    now += 8 * 60 * MINUTE
    use.look()
    now -= 60 * MINUTE
    use.look()
    is('ready')
    use.look()
    expect(used().reduce((sum, { seconds }) => sum + seconds, 0)).toBe(120)
  })

  it('goes on from nothing with a file that was cut short', () => {
    writeFileSync(file(), '{"id":"a')
    start().look()
    expect(told).toHaveLength(1)
    expect(existsSync(file())).toBe(true)
  })

  it('tells what runs when the runner stops', () => {
    const use = start()
    use.look()
    is('running')
    use.look()
    now += 30_000
    is('ready')
    use.shutdown()
    expect(used().at(-1)).toMatchObject({ seconds: 30 })
  })
})
