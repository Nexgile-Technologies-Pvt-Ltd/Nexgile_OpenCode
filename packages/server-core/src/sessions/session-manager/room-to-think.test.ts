import { describe, expect, it } from 'bun:test'
import { NO_ANSWER_WITHIN_LIMIT, SIDE_REQUEST_MAX_TOKENS } from '@nexgile/shared/agent'
import { queryWithRoomToThink } from './mini-completion'

/** A model that thinks for `thinking` tokens before its answer, within the request's output limit. */
function model(thinking: number, empty: 'error' | 'text' = 'error') {
  const limits: number[] = []
  return {
    limits,
    queryLlm: async ({ maxTokens = 0 }: { maxTokens?: number }) => {
      limits.push(maxTokens)
      if (maxTokens > thinking) return { text: 'Day 45 is still on time.' }
      if (empty === 'error') throw new Error(NO_ANSWER_WITHIN_LIMIT)
      return { text: '' }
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
    for (const empty of ['error', 'text'] as const) {
      const thinker = model(600, empty)
      expect((await queryWithRoomToThink(thinker, ask, undefined)).text).toBe('Day 45 is still on time.')
      expect(thinker.limits).toEqual([120, 120 + SIDE_REQUEST_MAX_TOKENS])
    }
  })

  it('is not asked again after another error', async () => {
    let calls = 0
    const broken = { queryLlm: async () => { calls++; throw new Error('Invalid API key') } } as never as Parameters<typeof queryWithRoomToThink>[0]
    await expect(queryWithRoomToThink(broken, ask, undefined)).rejects.toThrow('Invalid API key')
    expect(calls).toBe(1)
  })
})
