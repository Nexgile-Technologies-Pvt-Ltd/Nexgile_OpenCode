import { describe, expect, it } from 'bun:test'
import { usedChannelsInstrument, type UsedChannel } from '../used-channels.ts'

const setUp = () => {
  const said: UsedChannel[] = []
  return { said, instrument: usedChannelsInstrument({ known: new Set(['sessions:sendMessage']), log: used => said.push(used) }) }
}

describe('usedChannelsInstrument', () => {
  it('says each channel and answer code once', () => {
    const { said, instrument } = setUp()
    for (const code of ['OK', 'OK', 'FORBIDDEN_ROLE', 'OK']) {
      const request = instrument({ principal: { kind: 'person' } }, 'sessions:sendMessage')!
      expect(request.run(() => 7)).toBe(7)
      request.end(code)
    }
    expect(said).toEqual([{ channel: 'sessions:sendMessage', code: 'OK' }, { channel: 'sessions:sendMessage', code: 'FORBIDDEN_ROLE' }])
  })

  it('leaves out the platform\'s own calls and names that are no channel', () => {
    const { said, instrument } = setUp()
    expect(instrument({ principal: { kind: 'platform' } }, 'sessions:sendMessage')).toBeUndefined()
    expect(instrument({}, 'made:up')).toBeUndefined()
    expect(said).toEqual([])
  })
})
