/** RPO-10: when the Releases pages offer the agent: only for releases that name code, and while the switches it needs are on. */
import { describe, expect, test } from 'bun:test'
import type { FlagKey, Release } from '@nexgile/platform-client'
import { render, textOf } from '../../__tests__/fixtures'
import { ASK_RELEASE_FLAGS, askReleaseShown, COMPARE_RELEASES_FLAGS, compareCodeShown } from '../ask-agent'
import { AskAboutRelease, CompareCode } from '../AskAgentButtons'
import { readReleasesWithCode } from '../with-code'
import { release, uid } from './fixtures'

const all = () => true
const without = (off: FlagKey) => (_org: string, key: FlagKey) => key !== off
const at = (n: number | null, ref = 'v5'): Release['repositories'][number] => ({ repositoryId: n === null ? null : uid(n), fullName: `acme/r${n ?? 0}`, refType: 'tag', ref, commit: null })

describe('asking about a release', () => {
  test('for a release that names code in a repository of the project, while each switch is on', () => {
    expect(askReleaseShown('o', release({ repositories: [at(1)] }), all)).toBe(true)
    expect(askReleaseShown('o', release(), all)).toBe(false)
    // the repository was taken out of the project
    expect(askReleaseShown('o', release({ repositories: [at(null)] }), all)).toBe(false)
    for (const key of ASK_RELEASE_FLAGS) expect(askReleaseShown('o', release({ repositories: [at(1)] }), without(key))).toBe(false)
  })

  test('comparing: two releases of one repository, or one and the project now', () => {
    const [five, six, elsewhere] = [release({ repositories: [at(1)] }), release({ repositories: [at(2), at(1, 'v6')] }), release({ repositories: [at(3), at(null)] })]
    expect(compareCodeShown('o', five, six, all)).toBe(true)
    expect(compareCodeShown('o', five, null, all)).toBe(true)
    expect(compareCodeShown('o', five, elsewhere, all)).toBe(false)
    expect(compareCodeShown('o', release({ repositories: [at(null)] }), elsewhere, all)).toBe(false)
    expect(compareCodeShown('o', release(), null, all)).toBe(false)
    for (const key of COMPARE_RELEASES_FLAGS) expect(compareCodeShown('o', five, six, without(key))).toBe(false)
  })

  test("the buttons: a list's says which release; a name is text", () => {
    const five = release({ name: '<b>Five</b>', repositories: [at(1)] })
    const html = render(<AskAboutRelease orgId={uid(1)} release={five} of />)
    expect(textOf(html)).toBe('Ask about this release')
    expect(html).toContain('aria-label="Ask about this release: &lt;b&gt;Five&lt;/b&gt;"')
    expect(render(<AskAboutRelease orgId={uid(1)} release={release()} />)).toBe('')
    expect(textOf(render(<CompareCode orgId={uid(1)} from={five} to={null} />))).toBe('Compare the code')
  })
})

test('the releases to choose from: every page of them, those without code left out', async () => {
  const asked: unknown[] = []
  const pages = [[release({ id: uid(1), repositories: [at(1)] }), release({ id: uid(2) })], [release({ id: uid(3), state: 'planned', repositories: [at(1)] })]]
  const client = {
    call: (_route: string, input: { query: { cursor?: string } }) => {
      asked.push(input.query)
      const page = input.query.cursor ? 1 : 0
      return Promise.resolve({ items: pages[page], nextCursor: page === 0 ? 'next' : null })
    },
  } as unknown as Parameters<typeof readReleasesWithCode>[0]
  expect((await readReleasesWithCode(client, uid(1), uid(2))).map((r) => r.id)).toEqual([uid(1), uid(3)])
  expect(asked).toEqual([{ limit: 100 }, { limit: 100, cursor: 'next' }])
})
