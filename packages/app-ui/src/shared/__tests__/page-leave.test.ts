/** CTL-3: the app's own page load, when somebody's role changed, does not lose what the person is doing at that moment. */
import { afterEach, describe, expect, jest, test } from 'bun:test'
import { holdPageFor, isLeavingOnPurpose, KEEP_LIMIT_MS, keepBeforeLeaving, leavePageKeeping, resetPageLeaveForTests } from '../page-leave'

afterEach(resetPageLeaveForTests)

const later = <T = void>() => {
  const { promise, resolve, reject } = Promise.withResolvers<T>()
  return { promise, resolve, reject }
}
const ticks = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

describe('leavePageKeeping', () => {
  test('waits for what is under way, also for what that begins, then keeps the words, and only then goes', async () => {
    const said: string[] = []
    const [first, second] = [later<string>(), later()]
    const work = holdPageFor(first.promise)
    void work.then(() => holdPageFor(second.promise)).then(() => said.push('second over'))
    keepBeforeLeaving(async () => { said.push('kept') })
    const gone = leavePageKeeping(() => said.push('gone'))
    await ticks()
    expect(said).toEqual([])
    first.resolve('an answer')
    expect(await work).toBe('an answer')
    await ticks()
    expect(said).toEqual([])
    expect(isLeavingOnPurpose()).toBe(false)
    second.resolve()
    await gone
    expect(said).toEqual(['second over', 'kept', 'gone'])
    expect(isLeavingOnPurpose()).toBe(true)
  })

  test('something that fails holds nothing up, and its error reaches whoever waits for it', async () => {
    const said: string[] = []
    const failing = holdPageFor(Promise.reject(new Error('the line is gone')))
    failing.catch((error: Error) => said.push(error.message))
    keepBeforeLeaving(() => { throw new Error('nothing to keep') })
    keepBeforeLeaving(async () => { said.push('kept') })
    await leavePageKeeping(() => said.push('gone'))
    expect(said).toEqual(['the line is gone', 'kept', 'gone'])
  })

  test('what never ends holds the page for a limited time, less than the minute in which a changed role holds everywhere', async () => {
    expect(KEEP_LIMIT_MS).toBeLessThan(60_000)
    jest.useFakeTimers()
    try {
      const said: string[] = []
      void holdPageFor(new Promise(() => {}))
      const gone = leavePageKeeping(() => said.push('gone'), 5_000)
      jest.advanceTimersByTime(4_999)
      await ticks()
      expect(said).toEqual([])
      jest.advanceTimersByTime(1)
      await gone
      expect(said).toEqual(['gone'])
    } finally {
      jest.useRealTimers()
    }
  })

  test('with nothing to wait for it goes at once, and a keeper that was taken away is not asked', async () => {
    const said: string[] = []
    keepBeforeLeaving(async () => { said.push('kept') })()
    await leavePageKeeping(() => said.push('gone'))
    expect(said).toEqual(['gone'])
  })
})
