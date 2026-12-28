/** When a page counts as hung: only when it does not answer, never because a call takes long or a dialog is open. */
import { describe, expect, test } from 'bun:test'
import { HungPageError, unlessItHangs, type AskedPage } from '../hung-page'

const limits = { askAfterMs: 20, answerMs: 40 }
const never = new Promise<never>(() => {})
const page = (over: Partial<AskedPage> = {}) => {
  const calls: string[] = []
  return {
    calls,
    asked: {
      ask: async () => { calls.push('ask') },
      stopScript: async () => { calls.push('stop') },
      waits: () => false,
      ...over,
    } satisfies AskedPage,
  }
}

describe('a call on a page', () => {
  test('that ends soon asks the page nothing, whether it succeeds or fails', async () => {
    const { calls, asked } = page()
    expect(await unlessItHangs(Promise.resolve(3), asked, limits)).toBe(3)
    await expect(unlessItHangs(Promise.reject(new Error('no such button')), asked, limits)).rejects.toThrow('no such button')
    expect(calls).toEqual([])
  })

  test('that takes long is left alone while the page answers, also with an error', async () => {
    const { calls, asked } = page({ ask: async () => { calls.push('ask'); throw new Error('Execution context was destroyed') } })
    expect(await unlessItHangs(Bun.sleep(150).then(() => 'late'), asked, limits)).toBe('late')
    expect(calls.length).toBeGreaterThan(2)
    expect(calls).not.toContain('stop')
  })

  test('whose page stops answering ends, and its script is stopped', async () => {
    let answer = (_: unknown) => {}
    const { calls, asked } = page({
      ask: () => new Promise(resolve => { answer = resolve }),
      stopScript: async () => { calls.push('stop'); answer(1) },
    })
    const error = await unlessItHangs(never, asked, limits).then(() => null, (e: unknown) => e as HungPageError)
    expect(error).toBeInstanceOf(HungPageError)
    expect(error!.stopped).toBe(true)
    expect(error!.message).toContain('ran without an end, and was stopped')
    expect(calls).toEqual(['stop'])
  })

  test('whose page cannot be freed says that it has to be closed; a late failure of the call is nobody\'s', async () => {
    let fail = (_: Error) => {}
    const { asked } = page({ ask: () => never, stopScript: async () => { throw new Error('Target closed') } })
    const work = new Promise<never>((_, reject) => { fail = reject })
    await expect(unlessItHangs(work, asked, limits)).rejects.toThrow('could not be stopped. Close this browser')
    fail(new Error('Target closed'))
    await Bun.sleep(5)
  })

  test('waits as long as a dialog is open', async () => {
    let open = true
    const { calls, asked } = page({ waits: () => open, ask: () => never })
    const work = Bun.sleep(200).then(() => 'answered')
    setTimeout(() => { open = false }, 150)
    expect(await unlessItHangs(work, asked, { askAfterMs: 20, answerMs: 100 })).toBe('answered')
    expect(calls).toEqual([])
  })
})
