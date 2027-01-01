import { afterEach, describe, expect, it } from 'bun:test'
import { endWhenIdle } from '../src/engine/idle'

const IDLE = 60, LOOK = 5, LAST = 60
let stop = () => {}
afterEach(() => stop())

/** An engine, and what it did until now. */
function engine() {
  const did: string[] = []
  const here = { windows: 0 }
  stop = endWhenIdle({
    isNeeded: () => here.windows > 0,
    publish: () => did.push('is found again'), withdraw: () => did.push('is not found'), end: () => did.push('ends'),
    idleMs: IDLE, lookEveryMs: LOOK, lastLookMs: LAST,
  })
  return { did, here }
}
const until = async (isSo: () => boolean) => { for (const end = Date.now() + 5_000; !isSo() && Date.now() < end;) await Bun.sleep(1) }

describe('an engine that nobody needs', () => {
  it('is not found first, and ends when nobody was on the way', async () => {
    const { did } = engine()
    const from = Date.now()
    await until(() => did.length === 1)
    expect(did).toEqual(['is not found'])
    await until(() => did.length === 2)
    expect(did).toEqual(['is not found', 'ends'])
    expect(Date.now() - from).toBeGreaterThanOrEqual(IDLE + LAST)
    await Bun.sleep(IDLE + LAST + 20)
    expect(did).toHaveLength(2)
  })

  it('stays for whoever had read in the last moment where it is', async () => {
    const { did, here } = engine()
    await until(() => did.length === 1)
    here.windows = 1
    await until(() => did.length === 2)
    expect(did).toEqual(['is not found', 'is found again'])
    await Bun.sleep(IDLE + LAST + 20)
    expect(did).toHaveLength(2)
    // and it ends a whole while after they went, as always
    here.windows = 0
    const from = Date.now()
    await until(() => did.length === 4)
    expect(did).toEqual(['is not found', 'is found again', 'is not found', 'ends'])
    expect(Date.now() - from).toBeGreaterThanOrEqual(IDLE + LAST - LOOK)
  })

  it('stays while somebody is there', async () => {
    const { did, here } = engine()
    here.windows = 1
    await Bun.sleep(IDLE + LAST + 40)
    expect(did).toEqual([])
  })
})
