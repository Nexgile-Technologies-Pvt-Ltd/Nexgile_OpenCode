/** The wikis of the workspace's repositories, the runner's half (WIS-3): what is asked when, and what happens without an answer. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { isRepositoryWikiOffered } from '@nexgile/shared/repository-wiki/offered'
import { resetDisabledFeatures, setDisabledFeatures } from '../disabled-features.ts'
import { setLogWriters } from '../log.ts'
import { createPlatformApi } from '../platform-api.ts'
import { createRepositoryWiki, REPOSITORY_WIKI_FEATURE, WIKI_FIRST_MS, WIKI_UNREACHABLE_MS, type RunnerRepositoryWiki } from '../repository-wiki.ts'

const ANA = '01890000-0000-7000-8000-00000000000a'
const BEN = '01890000-0000-7000-8000-00000000000b'
const SHOP = {
  wikis: [{ repository: 'acme-dev/shop', pages: [{ slug: 'start-here', title: 'Start here', parent: null }] }],
  pages: [{ repository: 'acme-dev/shop', slug: 'start-here', title: 'Start here', commit: '9f3ab21c44', parts: [{ heading: '', text: 'A word of the page', isByHand: false, isToLookAt: false }] }],
  hits: null,
}
const NONE = { wikis: [], pages: [], hits: null }

describe('the wikis of a workspace', () => {
  let clock: number
  let asked: Array<{ body: Record<string, unknown>; authorization: string | null }>
  let answer: (body: Record<string, unknown>) => Response | Promise<Response>
  let lines: string[]
  let restoreLog: () => void
  let wiki: RunnerRepositoryWiki

  beforeEach(() => {
    clock = Date.parse('2026-01-05T09:00:00Z')
    asked = []
    answer = () => Response.json(SHOP)
    lines = []
    restoreLog = setLogWriters({ info: line => lines.push(line), warn: line => lines.push(line), error: line => lines.push(line) })
    wiki = createRepositoryWiki({
      api: createPlatformApi({
        baseUrl: 'https://platform.example.test', retries: 0, sleep: async () => {},
        fetch: async (url, init) => {
          expect(url).toBe('https://platform.example.test/internal/v1/runner/repository-wiki')
          const body = JSON.parse(String(init.body)) as Record<string, unknown>
          asked.push({ body, authorization: new Headers(init.headers).get('authorization') })
          return answer(body)
        },
      }),
      token: () => 'nrs_session', now: () => clock,
    })
  })
  afterEach(() => {
    wiki.stop()
    resetDisabledFeatures()
    restoreLog()
  })

  it('asks for the start of a chat once a minute for each person, also for chats that begin together', async () => {
    const [one, two] = await Promise.all([wiki.first(ANA), wiki.first(ANA), wiki.first(BEN), wiki.first(null)])
    expect(one).toEqual(SHOP)
    expect(two).toEqual(SHOP)
    expect(asked).toEqual([ANA, BEN, null].map(personId => ({ body: { personId }, authorization: 'Bearer nrs_session' })))
    clock += WIKI_FIRST_MS - 1
    await wiki.first(ANA)
    expect(asked).toHaveLength(3)
    clock += 1
    await wiki.first(ANA)
    expect(asked).toHaveLength(4)
  })

  it('the tool is there once a wiki was found, and gone when no person has one any more', async () => {
    expect(isRepositoryWikiOffered()).toBe(false)
    answer = () => Response.json(NONE)
    await wiki.first(ANA)
    expect(isRepositoryWikiOffered()).toBe(false)
    answer = () => Response.json(SHOP)
    await wiki.first(BEN)
    expect(isRepositoryWikiOffered()).toBe(true)
    clock += WIKI_FIRST_MS
    answer = () => Response.json(NONE)
    await wiki.first(ANA)
    expect(isRepositoryWikiOffered()).toBe(true)
    await wiki.first(BEN)
    expect(isRepositoryWikiOffered()).toBe(false)
    answer = () => Response.json(SHOP)
    clock += WIKI_FIRST_MS
    await wiki.first(BEN)
    wiki.stop()
    expect(isRepositoryWikiOffered()).toBe(false)
  })

  it('without an answer the chat begins without it, nobody waits again for half a minute, and what was known stays offered', async () => {
    await wiki.first(ANA)
    clock += WIKI_FIRST_MS
    let isAway = true
    answer = () => isAway ? Response.json({ error: { code: 'internal', message: 'x' } }, { status: 503 }) : Response.json(SHOP)
    expect(await wiki.first(ANA)).toBe('unreachable')
    expect(asked).toHaveLength(2)
    clock += WIKI_UNREACHABLE_MS - 1
    expect([await wiki.first(ANA), await wiki.first(BEN)]).toEqual(['unreachable', 'unreachable'])
    expect(asked).toHaveLength(2)
    expect(isRepositoryWikiOffered()).toBe(true)
    // the tool asks all the same: the agent waits for its answer, not a person for the start of a turn
    expect(await wiki.read({ personId: ANA, page: 'data' })).toBe('unreachable')
    isAway = false
    clock += 1
    expect(await wiki.first(ANA)).toEqual(SHOP)
  })

  it('a platform that does not know the route, or refuses the question, has no wiki; one that answers something else does not answer', async () => {
    for (const status of [404, 400]) {
      clock += WIKI_FIRST_MS
      answer = () => Response.json({ error: { code: 'not_found', message: 'x' } }, { status })
      expect(await wiki.first(ANA)).toEqual(NONE)
      expect(await wiki.read({ personId: ANA })).toEqual(NONE)
    }
    answer = () => Response.json({ wikis: 'many' })
    expect(await wiki.read({ personId: ANA })).toBe('unreachable')
    answer = () => new Response('<html>', { headers: { 'content-type': 'text/html' } })
    expect(await wiki.read({ personId: ANA })).toBe('unreachable')
    answer = () => { throw new TypeError('connect ECONNREFUSED') }
    expect(await wiki.read({ personId: ANA })).toBe('unreachable')
  })

  it('switched off: nothing is asked and nothing is offered; switched on again, it asks at once', async () => {
    await wiki.first(ANA)
    setDisabledFeatures([REPOSITORY_WIKI_FEATURE])
    expect(isRepositoryWikiOffered()).toBe(false)
    expect([await wiki.first(ANA), await wiki.read({ personId: ANA })]).toEqual(['off', 'off'])
    expect(asked).toHaveLength(1)
    setDisabledFeatures([])
    await wiki.first(ANA)
    expect(asked).toHaveLength(2)
    expect(isRepositoryWikiOffered()).toBe(true)
  })

  it('switched off while it asks: what comes is not told any more', async () => {
    answer = () => { setDisabledFeatures([REPOSITORY_WIKI_FEATURE]); return Response.json(SHOP) }
    expect(await wiki.first(ANA)).toBe('off')
    expect(isRepositoryWikiOffered()).toBe(false)
  })

  it('no word of a page, of a question or of the token stands in a log line', async () => {
    await wiki.first(ANA)
    await wiki.read({ personId: ANA, query: 'a secret question', repository: 'acme-dev/shop' })
    answer = () => Response.json({ error: { code: 'internal', message: 'x' } }, { status: 500 })
    await wiki.read({ personId: ANA, query: 'a secret question' })
    expect(lines.length).toBeGreaterThan(0)
    for (const word of ['A word of the page', 'a secret question', 'nrs_session']) expect(lines.join('\n')).not.toContain(word)
  })
})
