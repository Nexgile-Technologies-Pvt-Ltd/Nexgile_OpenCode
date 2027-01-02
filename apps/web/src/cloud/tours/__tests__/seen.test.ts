/** LST-6: who is told of the tour of Cowork, and that two parts of the page that ask for it ask the platform once. */
import { describe, expect, mock, test } from 'bun:test'
import type { StudioToursSeen } from '@nexgile/platform-client'
import { createToursSeen } from '../seen'

const NOTHING: StudioToursSeen = { tours: [], quiet: false }
const SHOWN = { step: null, address: null }

function world(answer: () => Promise<StudioToursSeen>) {
  const call = mock((route: string, _input: object): Promise<unknown> => (route === 'coworkTours.list' ? answer() : Promise.resolve(undefined)))
  const seen = createToursSeen({ call } as never, 'org')
  const told: Array<boolean | null> = []
  return { call, seen, told, stop: seen.subscribe(() => told.push(seen.knows())) }
}
const settled = () => new Promise((done) => setTimeout(done, 0))

describe('who knows of the tour', () => {
  test('nobody is told before the platform has answered, and then whoever has seen nothing', async () => {
    const { seen, told, call } = world(async () => NOTHING)
    expect(seen.knows()).toBeNull()
    await settled()
    expect([seen.knows(), told]).toEqual([false, [false]])
    // the tour asks for the same
    expect(await seen.read()).toEqual(NOTHING)
    expect(call).toHaveBeenCalledTimes(1)
  })

  test.each([
    ['who took it, or closed the line', { tours: [{ tour: 'cowork_places', step: null, address: null }], quiet: false }],
    ['who wants no tour to come by itself, as they said in Studio', { tours: [], quiet: true }],
  ])('%s is not told of it', async (_, answer) => {
    const { seen } = world(async () => answer)
    await settled()
    expect(seen.knows()).toBe(true)
  })

  test('when the platform cannot answer nobody is told, and the next page asks again', async () => {
    let isDown = true
    const { seen, call } = world(async () => { if (isDown) throw new Error('503'); return NOTHING })
    await settled()
    expect(seen.knows()).toBeNull()
    isDown = false
    seen.subscribe(() => {})
    await settled()
    expect([seen.knows(), call.mock.calls.length]).toEqual([false, 2])
  })

  test('closed while the answer is on its way: it stays closed', async () => {
    let answer = (_: StudioToursSeen): void => {}
    const { seen, told } = world(() => new Promise((done) => { answer = done }))
    await seen.keep('cowork_places', SHOWN)
    answer(NOTHING)
    await settled()
    expect([seen.knows(), told]).toEqual([true, [true]])
  })
})

describe('the tour goes on where it was left', () => {
  test('a page that opens it again hears what was kept since, without asking twice', async () => {
    const { seen, call } = world(async () => ({ tours: [{ tour: 'cowork_places', step: 'box', address: 'o/acme/agents/open' }], quiet: false }))
    await settled()
    await seen.keep('cowork_places', { step: 'talk', address: 'o/acme/agents/open' })
    expect(await seen.read()).toEqual({ tours: [{ tour: 'cowork_places', step: 'talk', address: 'o/acme/agents/open' }], quiet: false })
    expect(call.mock.calls.map(([route]) => route)).toEqual(['coworkTours.list', 'coworkTours.keep'])
  })

  test('asked for before the tour was loaded, it begins when it is, and once', () => {
    const { seen } = world(async () => NOTHING)
    seen.ask('cowork_places')
    const take = mock((_: string) => {})
    const stop = seen.onAsked(take)
    expect(take.mock.calls).toEqual([['cowork_places']])
    seen.ask('cowork_places')
    expect(take).toHaveBeenCalledTimes(2)
    stop()
    const next = mock((_: string) => {})
    seen.onAsked(next)
    expect(next).not.toHaveBeenCalled()
  })
})
