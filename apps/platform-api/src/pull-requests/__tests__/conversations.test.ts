/** What a Git host says about a pull request, as our page shows it: without what the page says by itself already (PRQ-5, #2296). */
import { describe, expect, test } from 'bun:test'
import { COVER_MARK, SUMMARY_MARK } from '../../review/host.ts'
import { wordsOfHost } from '../../review/hosts/words.ts'
import { reviewWords } from '../../review/texts.ts'
import { talkView } from '../review/conversations.ts'
import type { HostComment, HostConversation } from '../talk/host.ts'

const GITHUB = wordsOfHost('github')
let ids = 0
const comment = (body: string, over: Partial<HostComment> = {}): HostComment => ({ id: `c${++ids}`, author: null, isProgram: true, body, at: null, url: null, verdict: null, ...over })
const conversation = (comments: HostComment[], over: Partial<HostConversation> = {}): HostConversation => ({ key: null, path: null, spot: null, isOutdated: false, isSolved: false, comments, ...over })
const shown = (...conversations: HostConversation[]): string[] =>
  talkView({ provider: 'github', htmlUrl: 'https://github.com/acme/shop' } as Parameters<typeof talkView>[0], { conversations, isMore: false } as unknown as Parameters<typeof talkView>[1], { accounts: [], findings: new Set(), repairs: new Map() })
    .map((c) => c.comments.map((m) => m.body).join(' / '))

describe('what the automatic review wrote at the host', () => {
  const cover = reviewWords('a'.repeat(40), 3, GITHUB)
  const summary = `${GITHUB.hidden(SUMMARY_MARK)}\n\n### Nexgile review`
  test('its summary and the note that goes with its comments are no conversation here', () => {
    expect(cover).toStartWith(`<!-- ${COVER_MARK} -->\n\nNexgile read this change at aaaaaaa and wrote 3 comments.`)
    expect(shown(conversation([comment(summary)]), conversation([comment(cover)]), conversation([comment('Fine by me', { isProgram: false })]))).toEqual(['Fine by me'])
  })
  test('with an answer of somebody they are, and without their mark', () => {
    const [both, ...others] = shown(conversation([comment(cover), comment('Is that all?', { isProgram: false })]))
    expect(others).toEqual([])
    expect(both).toStartWith('Nexgile read this change at aaaaaaa')
    expect(both).toEndWith(' / Is that all?')
  })
  test('a person who writes the mark of the note hides nothing with it, and beside lines nothing is left out', () => {
    expect(shown(conversation([comment(`<!-- ${COVER_MARK} -->\n\nLook here`, { isProgram: false })]))).toEqual(['Look here'])
    expect(shown(conversation([comment(cover)], { path: 'src/a.ts' }))).toHaveLength(1)
  })
})
