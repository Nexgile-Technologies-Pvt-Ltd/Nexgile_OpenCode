/** SCN-7: what the runner hears about the check, and what it does when nobody answers. */
import { describe, expect, it } from 'bun:test'
import { createPublicCodeConnection } from '../connection.ts'
import type { PlatformApi } from '../../platform-api.ts'

const REPOSITORY = '01980000-0000-7000-8000-000000000001'
function platform(answer: (route: string) => unknown) {
  const calls: Array<{ route: string; token?: string | undefined; body: unknown }> = []
  const api = { call: async ({ route, token, body, schema }: { route: string; token?: string; body: unknown; schema: { parse(v: unknown): unknown } }) => { calls.push({ route, token, body }); return schema.parse(answer(route)) } } as unknown as PlatformApi
  return { api, calls }
}

describe('the connection', () => {
  it('asks once in a while what the organisation chose, for each repository', async () => {
    let now = 0
    const { api, calls } = platform(() => ({ isOn: true, service: false, waits: true }))
    const c = createPublicCodeConnection({ api, checkApi: api, token: () => 'short-lived', now: () => now })
    expect(await c.choice(REPOSITORY)).toMatchObject({ isOn: true, service: false, waits: true })
    await c.choice(REPOSITORY)
    expect(calls).toEqual([{ route: 'public-code', token: 'short-lived', body: { repositoryId: REPOSITORY } }])
    now += 21_000
    await c.choice(REPOSITORY)
    expect(calls).toHaveLength(2)
  })

  it('goes on with the last answer while nobody answers, and says null when there was none', async () => {
    let [now, isAway] = [0, true]
    const { api } = platform(() => { if (isAway) throw new Error('connection refused'); return { isOn: true, service: true } })
    const c = createPublicCodeConnection({ api, checkApi: api, token: () => 't', now: () => now })
    expect(await c.choice(REPOSITORY)).toBeNull()
    isAway = false
    expect((await c.choice(REPOSITORY))!.service).toBe(true)
    isAway = true
    now += 60_000
    expect((await c.choice(REPOSITORY))!.isOn).toBe(true)
  })

  it('a check without an answer, or with one in another shape, is no check', async () => {
    const request = { repositoryId: REPOSITORY, branch: 'b', files: [] }
    for (const answer of [() => { throw new Error('504') }, () => ({ state: 'checked', outcome: 'free' }), () => 'ok', () => null]) {
      const { api } = platform(answer)
      expect(await createPublicCodeConnection({ api, checkApi: api, token: () => 't' }).check(request as never)).toBeNull()
    }
  })

  it('lines that nobody takes hold nothing up', async () => {
    const { api } = platform(() => { throw new Error('away') })
    await createPublicCodeConnection({ api, checkApi: api, token: () => 't' }).lines({ checkId: REPOSITORY, lines: [], pullRequest: null })
  })
})
