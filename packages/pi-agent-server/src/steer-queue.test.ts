import { describe, expect, it } from 'bun:test'
import { dropSteers, WaitingSteers, type SteerQueueSession } from './steer-queue.ts'

/** The Pi SDK session's queue, as AgentSession keeps it */
function fakeSession(steering: string[], followUp: string[] = []) {
  const state = { steering: [...steering], followUp: [...followUp], cleared: 0 }
  const session: SteerQueueSession = {
    getSteeringMessages: () => state.steering,
    clearQueue: () => {
      state.cleared++
      const out = { steering: state.steering, followUp: state.followUp }
      state.steering = []
      state.followUp = []
      return out
    },
    steer: async (text: string) => { state.steering.push(text) },
    followUp: async (text: string) => { state.followUp.push(text) },
  }
  return { session, state }
}

describe('dropSteers', () => {
  it('removes only the given steers and keeps the others and follow-ups in order', async () => {
    const { session, state } = fakeSession(['A', 'B', 'C'], ['next prompt'])
    expect(await dropSteers(session, ['B'])).toBe(1)
    expect(state.steering).toEqual(['A', 'C'])
    expect(state.followUp).toEqual(['next prompt'])
  })

  it('removes one copy per given text', async () => {
    const { session, state } = fakeSession(['T', 'T', 'U'])
    expect(await dropSteers(session, ['T'])).toBe(1)
    expect(state.steering).toEqual(['T', 'U'])
  })

  it('leaves the queue alone when none of them is queued (the model already read them)', async () => {
    const { session, state } = fakeSession(['A'], ['F'])
    expect(await dropSteers(session, ['gone'])).toBe(0)
    expect(state.cleared).toBe(0)
    expect(state.steering).toEqual(['A'])
    expect(state.followUp).toEqual(['F'])
  })

  it('empties the queue when every queued steer is taken back', async () => {
    const { session, state } = fakeSession(['A', 'B'])
    expect(await dropSteers(session, ['A', 'B'])).toBe(2)
    expect(state.steering).toEqual([])
  })
})

describe('WaitingSteers', () => {
  it('hands steers sent before the session existed to it, in order, once', async () => {
    const waiting = new WaitingSteers()
    waiting.add('first')
    waiting.add('second')
    const { session, state } = fakeSession([])
    expect(await waiting.deliverTo(session)).toBe(2)
    expect(state.steering).toEqual(['first', 'second'])
    expect(waiting.size).toBe(0)
    expect(await waiting.deliverTo(session)).toBe(0)
    expect(state.steering).toEqual(['first', 'second'])
  })

  it('keeps what a disposed session still had queued for the next one', async () => {
    const waiting = new WaitingSteers()
    waiting.add('before')
    waiting.keepFrom(fakeSession(['queued in the old one']).session)
    const next = fakeSession([])
    await waiting.deliverTo(next.session)
    expect(next.state.steering).toEqual(['before', 'queued in the old one'])
  })

  it('drops taken-back steers once each and returns the ones it did not hold', () => {
    const waiting = new WaitingSteers()
    waiting.add('T')
    waiting.add('T')
    waiting.add('U')
    expect(waiting.drop(['T', 'gone'])).toEqual(['gone'])
    expect(waiting.size).toBe(2)
    expect(waiting.drop(['T', 'U'])).toEqual([])
    expect(waiting.size).toBe(0)
  })
})
