/**
 * What a cloud run's pull request says of how its change was tried out (CWK-4, CWK-5) and of what the checks left (CWK-3), without a database:
 * what goes first when a Git host takes little text, and the same text at each host, over its fake. Who writes it when, with the test cases, the
 * film and a public repository: `test/handoff-tries.integration.ts` and `test/handoff-films.integration.ts`.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { CloudRunLeft } from '@nexgile/platform-client'
import { TRY_LINES_BEGIN, TRY_LINES_END } from '@nexgile/shared/threads/try-out'
import { azureUnderTest, bitbucketServerUnderTest, bitbucketUnderTest, githubUnderTest, gitlabUnderTest, type HostUnderTest } from '../../../test/helpers/host-clients.ts'
import { withBothParts, type ToTell, type TryDetails } from '../pull-request-text.ts'
import { BODY_LIMITS } from '../pull-requests.ts'

setDefaultTimeout(60_000)
const AT = '2026-12-28T10:00:00.000Z'
const LINK = 'https://app.nexgile.test/run/01a2bce4-15a7-709d-b96d-e04c0f4df2b9?round=1'
const PICTURE = `https://app.nexgile.test/api/v1/orgs/01a2bce4-15a7-709d-b96d-e04c0f4df2b9/run-pictures/${'k'.repeat(43)}.jpg`
const BODY = 'Keeps the basket.\n\n- one | two\n\nWork item: [SHOP-1](https://app.nexgile.test/x)'
const RESULTS = ['holds', 'does_not_hold', 'could_not_try'] as const
const tried = (count: number, words = 'The basket holds what was put into it on the other device') => ({
  round: 1, at: AT, outdated: false, key: 'k',
  row: {
    round: 1, time: 1, at: AT, state: 'tried', kind: 'web', why: null, phone: true, extras: [],
    lines: Array.from({ length: count }, (_, i) => ({ line: i + 1, text: `${words} (${i + 1})`, result: RESULTS[i % 3]!, sentence: `It showed ${i + 1} things and then the page said that they are gone.`, second: i * 9 })),
  },
}) as unknown as ToTell['tried']
const details = (count: number, over: Partial<TryDetails> = {}): TryDetails => ({ link: LINK, hasVideo: true, picture: PICTURE, tests: Array.from({ length: count }, (_, i) => [`TC-${i + 1}`]), isPublic: false, ...over })
const left = (count: number): ToTell['left'] => ({ round: 1, key: 'l', is: { at: AT, lines: Array.from({ length: count }, (_, i) => ({ weight: 'fix', place: `src/basket.ts:${i + 1}`, text: `What was found, number ${i + 1}, stops the change until somebody looks at it.` })) } as unknown as CloudRunLeft })
const rows = (text: string) => text.split('\n').filter((l) => l.startsWith('|')).slice(2)
const [GITHUB, AZURE] = [BODY_LIMITS.github!, BODY_LIMITS.azure_devops!]

describe('where there is room', () => {
  test('all of it: the picture, each line with its test and its place in the video, what was seen, what was found, and what stood there', () => {
    const text = withBothParts(BODY, { tried: tried(3), left: left(2) }, GITHUB, details(3))
    expect(text).toStartWith(`${TRY_LINES_BEGIN}\n**Tried out** in the running application, also in the window of a phone: 1 of 3 "Done when" lines holds. [Watch the agent use it](${LINK})\n\n[![What the agent saw](${PICTURE})](${LINK})\n\n| "Done when" | Result | Test case | In the video |\n`)
    expect(rows(text)).toEqual([1, 2, 3].map((n) => `| The basket holds what was put into it on the other device (${n}) | ${['Holds', '**Does not hold**', 'Not tried'][n - 1]} | TC-${n} | [0:${String((n - 1) * 9).padStart(2, '0')}](${LINK}&at=${(n - 1) * 9}) |`))
    expect(text).toContain('It showed 2 things and then the page said that they are gone.')
    expect(text).toContain('What was found, number 2')
    expect(text).toContain(BODY)
    // written again, it is the same text
    expect(withBothParts(text, { tried: tried(3), left: left(2) }, GITHUB, details(3))).toBe(text)
  })

  test('without a try only what was found, and without that only the try', () => {
    expect(withBothParts(BODY, { tried: null, left: left(1) }, GITHUB)).not.toContain(TRY_LINES_BEGIN)
    expect(withBothParts(BODY, { tried: tried(1), left: null }, GITHUB, details(1))).not.toContain('What was found')
  })
})

describe('where there is little', () => {
  const sizes = (body: string, lines: number, findings: number, over: Partial<TryDetails> = {}) => (max: number) => withBothParts(body, { tried: tried(lines), left: left(findings) }, max, details(lines, over))

  test('the names of what does not hold go first, then the words of the lines and their links, then what was found, the table, and the link last', () => {
    const at = sizes(BODY, 12, 8)
    const seen: string[] = []
    let before = Infinity
    for (let max = GITHUB; max > 0; max = before - 1) {
      const text = at(max)
      if (text.length > max) break
      before = text.length
      const [first] = rows(text)
      seen.push([
        text.includes('It showed 2 things') ? 'seen' : '', text.includes(PICTURE) ? 'picture' : '', text.includes(`${LINK}&at=`) ? 'links' : '', !first ? '' : first.startsWith('| Line 1 ') ? 'numbers' : 'words',
        `${text.match(/What was found, number/g)?.length ?? 0} found`, text.includes(LINK) ? 'link' : '',
      ].filter(Boolean).join(', '))
      // what the pull request says of itself, and the counts, are there whatever goes
      expect(text).toContain(BODY)
      expect(text).toContain('4 of 12 "Done when" lines hold.')
    }
    expect(seen).toEqual(['seen, picture, links, words, 8 found, link', 'picture, links, words, 8 found, link', 'words, 8 found, link', 'words, 5 found, link', 'numbers, 5 found, link', 'numbers, 2 found, link', '2 found, link', '0 found, link', '0 found'])
  })

  test('twenty long lines, with what was found and a long text of its own, fit what Azure DevOps takes, each with its test and its minute', () => {
    const own = 'Why it was built like this. '.repeat(50).trim()
    const text = withBothParts(own, { tried: tried(20, 'A customer who signs in on another device finds each thing that was put into the basket before, with its number and its price'), left: left(3) }, AZURE, details(20))
    expect(text.length).toBeLessThanOrEqual(AZURE)
    expect(text).toContain(own)
    expect(rows(text)).toHaveLength(20)
    expect(rows(text)[19]).toMatch(/\| \*\*Does not hold\*\* \| TC-20 \| 2:51 \|$/)
    expect(text).toContain(`[Watch the agent use it](${LINK})`)
  })

  test('in a public repository no word of the item comes back, however little room there is', () => {
    const at = sizes(BODY, 12, 0, { isPublic: true, picture: null })
    for (let max = GITHUB, before = GITHUB; max > 0; max = before - 1) {
      const text = at(max)
      for (const word of ['The basket holds', 'It showed']) expect(text).not.toContain(word)
      if (text.length > max) break
      before = text.length
    }
    const notStarted = { ...tried(1)!, row: { ...tried(1)!.row, state: 'not_started', why: 'the shop of customer Meyer needs a key' } } as ToTell['tried']
    for (const max of [GITHUB, BODY.length + 200, 10]) expect(withBothParts(BODY, { tried: notStarted, left: null }, max, details(1, { isPublic: true }))).not.toContain('Meyer')
  })
})

for (const [start, provider] of [[githubUnderTest, 'github'], [gitlabUnderTest, 'gitlab'], [azureUnderTest, 'azure_devops'], [bitbucketUnderTest, 'bitbucket'], [bitbucketServerUnderTest, 'bitbucket']] as const) {
  describe(`at ${start.name.replace('UnderTest', '')}`, () => {
    let h: HostUnderTest
    beforeAll(async () => {
      h = await start()
    })
    afterAll(() => h.stop())

    test('twelve lines, each with its test and its minute, come back as they were written; a later try takes their place', async () => {
      const first = h.git.write('main', { 'README.md': '# Shop\n' }, { message: 'The first file' })!
      h.git.write('nexgile/thread-x/1', { 'basket.ts': 'export {}\n' }, { parent: first })
      const { number } = await h.host.openPullRequest(h.ref, { head: 'nexgile/thread-x/1', base: 'main', title: 'Keeps the basket', body: BODY })
      const write = async (told: Pick<ToTell, 'tried' | 'left'>, count: number) => {
        const { body } = (await h.host.readPullRequest!(h.ref, number))!
        const next = withBothParts(body, told, BODY_LIMITS[provider]!, details(count))
        await h.host.updatePullRequestBody(h.ref, number, next)
        const kept = (await h.pullRequest(number)).body
        expect(kept).toBe(next)
        return kept
      }
      const text = await write({ tried: tried(12), left: left(4) }, 12)
      expect(rows(text)).toHaveLength(12)
      for (const [i, row] of rows(text).entries()) {
        expect(row).toContain(`TC-${i + 1} | `)
        expect(row).toContain(`${Math.floor((i * 9) / 60)}:${String((i * 9) % 60).padStart(2, '0')}`)
      }
      expect(text).toContain(`[Watch the agent use it](${LINK})`)
      expect(text).toContain(BODY)
      const later = await write({ tried: tried(1), left: null }, 1)
      expect(rows(later)).toHaveLength(1)
      expect(later.split(TRY_LINES_END)).toHaveLength(2)
      expect(later).toContain(BODY)
    })
  })
}
