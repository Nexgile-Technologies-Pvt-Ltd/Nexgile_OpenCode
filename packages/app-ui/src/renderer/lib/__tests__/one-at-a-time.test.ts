import { describe, expect, it } from 'bun:test'
import { oneAtATime } from '../one-at-a-time'

describe('oneAtATime', () => {
  it('runs a double click once, and the next click after it is done', async () => {
    const once = oneAtATime()
    const started: string[] = []
    let finish = () => {}
    const first = once(() => { started.push('first'); return new Promise<void>(resolve => { finish = resolve }) })
    await once(async () => { started.push('second click') })
    finish()
    await first
    await once(async () => { started.push('later') })
    expect(started).toEqual(['first', 'later'])
  })

  it('takes the next click after an action that failed', async () => {
    const once = oneAtATime()
    await expect(once(async () => { throw new Error('refused') })).rejects.toThrow('refused')
    let ran = false
    await once(async () => { ran = true })
    expect(ran).toBe(true)
  })
})
