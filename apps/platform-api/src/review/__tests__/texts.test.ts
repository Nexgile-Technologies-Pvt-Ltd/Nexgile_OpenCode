/** PRQ-1: what the automatic review writes on a code host. An agent's words may come from a stranger's pull request: they are shown as text, never as more. */
import { describe, expect, test } from 'bun:test'
import { findingMark, SUMMARY_MARK } from '../host.ts'
import { GITHUB_WORDS as H } from '../hosts/words.ts'
import { checkState, countWords, fenced, fileComment, findingComment, plainText, reasonWords, solvedComment, summaryComment, type FindingWords, type SummaryInput } from '../texts.ts'

const SHA = '9f3ab21c'.padEnd(40, '0')
const F: FindingWords = {
  id: '0190a000-0000-7000-8000-000000000001', path: 'src/orders/total.ts', line: 41, startLine: null, severity: 'must', category: 'correctness', certainty: 'sure', title: 'An empty order crashes', reason: '`lines[0]` is missing for an order without lines.',
  failure: 'total({ lines: [] }) throws.', suggestion: 'const first = lines[0]?.price ?? 0', code: 'const first = lines[0].price', rule: null, rulePath: null,
}
const summary = (more: Partial<SummaryInput> = {}): string =>
  summaryComment({ headSha: SHA, says: 'Adds up the orders.', counts: { must: 0, should: 0, note: 0, solved: 0, files: 3, filesRead: 3 } as SummaryInput['counts'], open: [], solved: [], notRead: [], moreFiles: false, missing: null, url: null, ...more }, H)

describe('words of an agent', () => {
  test('nothing of it is a picture, a link, HTML, a call to a person or to another issue', () => {
    const shown = (text: string): string => plainText(text)
    for (const [text, never] of [
      ['![x](https://evil.example/p.png?d=secret)', /!\[[^\]]*\]\(/], ['[here](https://evil.example)', /(?<!\\)\[here\]\(/], ['<img src=x onerror=alert(1)>', /<img/], ['<!-- nexgile:finding -->', /<!--/], ['</details>', /<\/details>/],
      ['ask @octocat', /@octocat/], ['see #12 and GH-12', /#12|GH-12/], ['octo-org/alpha#7', /#7/], ['www.evil.example', /(?<!`)www\.evil/], ['[a]: https://evil.example', /^\[a\]:/], ['<https://evil.example>', /<https/],
    ] as const) expect([text, never.test(shown(text))]).toEqual([text, false])
  })
  test('a line stays a line: no heading, list, quotation or rule; words with underscores and code stay readable', () => {
    expect(plainText('# Big\n- one\n1. two\n> three\n---\n===')).toBe('\\# Big\n\\- one\n1\u200b. two\n\\> three\n\\---\n\\===')
    expect(plainText('snake_case_name and `a*b` and *bold* and _it_')).toBe('snake_case_name and `a*b` and \\*bold\\* and \\_it\\_')
    expect(plainText('Prüfe `größe` für 数据 🙂')).toBe('Prüfe `größe` für 数据 🙂')
    expect(plainText('an open ` alone')).toBe("an open ' alone")
    expect(plainText('')).toBe('')
  })
  test('code that holds a fence gets a longer one', () => {
    expect(fenced('a\n```\nb', 'suggestion')).toBe('````suggestion\na\n```\nb\n````')
    expect(fenced('x'.repeat(3) + '`````')).toStartWith('``````\n')
    // a proposal that deletes the line
    expect(fenced('', 'suggestion')).toBe('```suggestion\n\n```'.replace('\n\n', '\n'))
  })
})

describe('the comment of a finding', () => {
  test('beside a line: how bad, how sure, why, how it goes wrong, and the change that one press takes over', () => {
    const text = findingComment(F, H)
    expect(text.split('\n\n')).toEqual([
      '**Must be fixed** · sure', '**An empty order crashes.** `lines[0]` is missing for an order without lines.', expect.stringContaining('How it goes wrong: total({ lines: '), '```suggestion\nconst first = lines[0]?.price ?? 0\n```', expect.stringContaining('Close this conversation if it is no problem'),
      `<!-- ${findingMark(F.id)} -->`,
    ])
    expect(findingComment({ ...F, suggestion: null }, H)).not.toContain('```')
  })
  test('at the file: the line is said, and no press takes over what stands elsewhere', () => {
    const text = fileComment(F, H)
    expect(text).toContain('**Must be fixed** · sure · line 41')
    expect(text).toContain('```\nconst first = lines[0].price\n```\n\nProposed instead:\n\n```\nconst first = lines[0]?.price ?? 0\n```')
    expect(text).not.toContain('```suggestion')
  })
  test('solved: it says by which commit, and is found again by the same mark', () => {
    const text = solvedComment(F, SHA, H)
    expect(text).toStartWith('**Solved in 9f3ab21**')
    expect(text).toContain(findingMark(F.id))
    expect(text).not.toContain('suggestion')
  })
})

describe('the summary', () => {
  test('without a finding, with some, and with what was solved', () => {
    expect(summary()).toBe(`<!-- ${SUMMARY_MARK} -->\n\n### Nexgile review\n\nAdds up the orders.\n\n**No mistakes found.**\n\n<sub>Read 3 of 3 files at 9f3ab21. This text is changed at each new commit.</sub>`)
    const text = summary({ counts: { must: 1, should: 0, note: 2, solved: 1, files: 1, filesRead: 1 } as SummaryInput['counts'], open: [{ ...F, url: 'https://git.example/pull/7#discussion_r1' }, { ...F, id: 'b', severity: 'note', line: 5, url: null }], solved: ['The key is in the log.'], url: 'https://app.example/x' })
    expect(text).toContain('**1 must be fixed · 2 notes**')
    expect(text).toContain('- **Must be fixed** [`src/orders/total.ts:41`](https://git.example/pull/7#discussion_r1) An empty order crashes.')
    // the one that has no comment of its own is written out
    expect(text).toContain('<details><summary>An empty order crashes (src/orders/total.ts, line 5)</summary>')
    expect(text).toContain('Solved in 9f3ab21: The key is in the log.')
    expect(text).toContain('Read 1 of 1 file at 9f3ab21. This text is changed at each new commit. [Open in Nexgile](https://app.example/x)')
  })
  test('what was not read is named with its reason, apart from what has nothing to read', () => {
    const text = summary({ notRead: [{ path: 'big.ts', why: 'room' }, { path: 'a`b.png', why: 'binary' }, { path: 'bun.lock', why: 'lock' }, { path: 'yarn.lock', why: 'lock' }], moreFiles: true })
    expect(text).toContain('**Not read: 1 file.**')
    expect(text).toContain('- `big.ts`: there was no room for it')
    expect(text).toContain('Nothing to read in 3 files: 1 not text, 2 a lock file.')
    expect(text).toContain('does not list all files')
    const many = summary({ notRead: Array.from({ length: 250 }, (_, i) => ({ path: `f${i}.ts`, why: 'room' as const })) })
    expect(many).toContain('- and 150 more')
  })
  test('a review that did not come to its end never says that there are no mistakes', () => {
    const text = summary({ missing: reasonWords('timeout', H) })
    expect(text).toContain('**This review did not come to its end.** It took too long. What is open from before still counts.')
    expect(text).not.toContain('No mistakes')
    expect(summary({ counts: { must: 0, should: 0, note: 0, solved: 0, files: 2, filesRead: 0 } as SummaryInput['counts'] })).toContain('There was nothing to review in this commit.')
  })
  test('it never is longer than GitHub takes, and no fold stays open', () => {
    const open = Array.from({ length: 60 }, (_, i) => ({ ...F, id: String(i), line: i + 1, url: null, reason: 'r'.repeat(1_900), failure: 'f'.repeat(1_900) }))
    const text = summary({ open })
    expect(text.length).toBeLessThan(65_536)
    expect(text.split('<details>').length).toBe(text.split('</details>').length)
    expect(text).toStartWith(`<!-- ${SUMMARY_MARK} -->`)
  })
})

describe('the check', () => {
  const counts = (must: number, should = 0, note = 0) => ({ must, should, note }) as never
  test('red only for what must be fixed; a review that failed blocks nobody', () => {
    const of = (status: string, reason: string | null = null, c: never | null = null) => checkState({ status, reason, counts: c }, 'S', H)
    expect(of('queued')).toEqual({ status: 'queued', line: 'Waits to begin' })
    expect(of('running')).toEqual({ status: 'in_progress', line: 'Reads the pull request' })
    expect(of('completed', null, counts(1, 1))).toEqual({ status: 'completed', conclusion: 'failure', title: '1 must be fixed · 1 should be fixed', summary: 'S', line: '1 must be fixed · 1 should be fixed' })
    expect(of('completed', null, counts(0, 2, 1))).toMatchObject({ conclusion: 'success', title: '2 should be fixed · 1 note' })
    expect(of('completed', null, counts(0))).toMatchObject({ conclusion: 'success', title: 'No mistakes found' })
    expect(of('failed', 'cost_limit')).toMatchObject({ conclusion: 'neutral', summary: 'It reached the cost that one review may have.', line: 'The review did not come to its end. It reached the cost that one review may have.' })
    expect(of('failed', 'what_nobody_knows')).toMatchObject({ conclusion: 'neutral', summary: 'Something went wrong.' })
    expect(of('canceled', 'newer_commit')).toMatchObject({ conclusion: 'cancelled' })
    expect(of('skipped', 'plan_limit')).toMatchObject({ conclusion: 'skipped' })
    expect(reasonWords('constructor', H)).toBe('Something went wrong.')
    expect(countWords({ must: 0, should: 0, note: 0 })).toBeNull()
  })
})
