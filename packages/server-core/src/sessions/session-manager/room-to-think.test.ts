import { describe, expect, it } from 'bun:test'
import { NO_ANSWER_WITHIN_LIMIT, SIDE_REQUEST_MAX_TOKENS } from '@nexgile/shared/agent'
import { queryWithRoomToThink } from './mini-completion'

/** A model that thinks for `thinking` tokens before its answer, within the request's output limit. */
function model(thinking: number, answer = 'Day 45 is still on time.') {
  const limits: number[] = []
  return {
    limits,
    queryLlm: async ({ maxTokens = 0 }: { maxTokens?: number }) => {
      limits.push(maxTokens)
      if (maxTokens > thinking) return { text: answer }
      throw new Error(NO_ANSWER_WITHIN_LIMIT)
    },
  } as never as Parameters<typeof queryWithRoomToThink>[0] & { limits: number[] }
}

const ask = { prompt: 'Explain 45 days', maxTokens: 120 }

describe("a page's question to the AI model (ART-76)", () => {
  it('is asked once, with the limit of the page, when the model answers at once', async () => {
    const quick = model(0)
    expect((await queryWithRoomToThink(quick, ask, undefined)).text).toBe('Day 45 is still on time.')
    expect(quick.limits).toEqual([120])
  })

  it('is asked again with room to think when a model used the whole limit on thinking', async () => {
    const thinker = model(600)
    expect((await queryWithRoomToThink(thinker, ask, undefined)).text).toBe('Day 45 is still on time.')
    expect(thinker.limits).toEqual([120, 120 + SIDE_REQUEST_MAX_TOKENS])
  })

  it('is not asked, and paid, twice when the model answered with nothing', async () => {
    const silent = model(0, '')
    expect((await queryWithRoomToThink(silent, ask, undefined)).text).toBe('')
    expect(silent.limits).toEqual([120])
  })

  it('is not asked again after another error', async () => {
    let calls = 0
    const broken = { queryLlm: async () => { calls++; throw new Error('Invalid API key') } } as never as Parameters<typeof queryWithRoomToThink>[0]
    await expect(queryWithRoomToThink(broken, ask, undefined)).rejects.toThrow('Invalid API key')
    expect(calls).toBe(1)
  })
})
