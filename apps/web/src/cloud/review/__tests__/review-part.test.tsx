/** PRQ-1: the review of a pull request as Cowork's cards draw it. What a press does at the platform is in review-store.test.ts and the browser tests. */
import { describe, expect, test } from 'bun:test'
import { createElement } from 'react'
import { render, textOf } from '../../../specs/__tests__/fixtures'
import { FindingCard, type FindingCardProps } from '../FindingCard'
import { ReviewPart, type ReviewPartProps } from '../ReviewPart'
import { changeLines, pullRequestAt, standKey, wordsParts } from '../review-words'
import { answerOf, findingOf, fixOf, PR_URL, reviewOf } from './fixtures'

const plain = (s: string) => textOf(s).replace(/[\u2066-\u2069]/g, '')
const no = async () => null
const store = { load: async () => {}, again: no, setStatus: no, fix: no }
const part = (answer: ReturnType<typeof answerOf> | null, over: Partial<ReviewPartProps> = {}) =>
  render(createElement(ReviewPart, { url: PR_URL, isOpen: true, state: { answer, problem: null, isReading: false, isOff: false }, store, mayWrite: true, mayAsk: true, canStart: true, ...over }))
const card = (finding = findingOf(), over: Partial<FindingCardProps> = {}) => render(createElement(FindingCard, { finding, url: PR_URL, isOpen: true, onStatus: no, onFix: no, ...over }))

describe('the part under a card', () => {
  test('says how much is open, what the change does and how much was read', () => {
    const html = part(answerOf({ findings: [findingOf(), findingOf({ severity: 'note' }), findingOf({ severity: 'note' }), findingOf({ status: 'solved' }), findingOf({ status: 'closed', severity: 'should' })] }))
    const text = plain(html)
    expect(text).toContain('Nexgile review 1 must be fixed 2 notes Review again')
    expect(text).toContain('Rounds once instead of per line, which repairs the cent that was missing. Read 3 of 3 files at 9f3ab21. Show 5 findings')
    expect(html).toContain('aria-expanded="false"')
    // the findings are drawn when somebody opens the list
    expect(html).not.toContain('data-review-finding')
  })

  test('nothing for a repository that nobody turned on, or before the answer is there', () => {
    expect(part(null)).toBe('')
    expect(part(answerOf({ isOn: false, review: null, findings: [] }))).toBe('')
    // switched off later: what was found stays readable
    const later = part(answerOf({ isOn: false }))
    expect(plain(later)).toContain('1 must be fixed')
    expect(later).not.toContain('data-review-again')
  })

  test('where a review stands, and why it did not come to its end', () => {
    const says = (review: Parameters<typeof reviewOf>[0]) => plain(part(answerOf({ review: reviewOf(review), findings: [] })))
    expect(says({ status: 'queued' })).toBe('Nexgile review The review waits for its turn.')
    expect(says({ status: 'running', step: 'look' })).toContain('An agent reads the change now.')
    expect(says({ status: 'running', step: 'write' })).toContain('The comments are written at GitHub now.')
    expect(says({ status: 'failed', reason: 'timeout' })).toContain('it took too long.')
    expect(says({ status: 'skipped', reason: 'no_ai_connection' })).toContain('Settings, AI')
    expect(says({ status: 'failed', reason: 'constructor' })).toContain('The review did not come to its end.')
    expect(says({})).toContain('Nothing was found that has to be repaired.')
    expect(plain(part(answerOf({ review: null, findings: [] })))).toContain('Not reviewed yet.')
    expect(standKey(reviewOf())).toBeNull()
  })

  test('PRQ-2: which rules it followed, the rule that the change breaks, and what it cost of what it may', () => {
    const rule = (text: string) => ({ text, path: 'REVIEW.md' })
    const files = (...states: Array<[string, 'read' | 'cut' | 'link' | 'empty']>) => reviewOf({ rules: { branch: 'main', files: states.map(([path, state]) => ({ path, state })) } })
    const says = (over: Parameters<typeof answerOf>[0]) => plain(part(answerOf(over)))
    expect(says({ review: files(['REVIEW.md', 'read']), findings: [findingOf({ rule: rule('Prices are rounded once, at the end') })], spentUsd: 0.34, limitUsd: 2 })).toContain('Follows REVIEW.md Rule “Prices are rounded once, at the end” · $0.34 of $2.00')
    expect(says({ review: files(['REVIEW.md', 'read'], ['web/REVIEW.md', 'cut']), findings: [findingOf({ rule: rule('A') }), findingOf({ rule: rule('A') }), findingOf({ rule: rule('B') })] })).toContain('Follows REVIEW.md and 1 more file Rule “A” and 1 more A file with rules was not read, or not to its end.')
    // a rule that is not broken any more is not named, an empty file is none, and without rules there is only the cost
    expect(says({ review: files(['REVIEW.md', 'empty']), findings: [findingOf({ status: 'solved', rule: rule('A') })], spentUsd: 0.004, limitUsd: 2 })).toContain('at 9f3ab21. $0.0040 of $2.00')
    // a platform of the release before
    expect(part(answerOf())).not.toContain('data-review-followed')
  })

  test('PRQ-2: why a review was left out', () => {
    const says = (reason: string) => plain(part(answerOf({ review: reviewOf({ status: 'skipped', reason }), findings: [] })))
    expect(['author_left_out', 'fork_left_out', 'stranger_left_out', 'pr_cost_limit', 'repository_day_limit', 'repository_month_limit'].map(says).filter((s) => s.includes('did not come to its end'))).toEqual([])
    expect(says('repository_month_limit')).toContain('Not reviewed: the repository reached its limit for this month.')
  })

  test('who only reads, and a pull request that is merged, get no buttons', () => {
    expect(part(answerOf(), { mayWrite: false, mayAsk: false, canStart: false })).not.toContain('data-review-again')
    // an own role that may make workspaces, and start no work
    expect(part(answerOf(), { mayAsk: false, canStart: false })).not.toContain('data-review-again')
    expect(part(answerOf(), { isOpen: false })).not.toContain('data-review-again')
    expect(part(answerOf({ review: reviewOf({ status: 'running' }) }))).not.toContain('data-review-again')
  })

  test('a read that failed keeps what is known, and offers to try again', () => {
    const html = part(answerOf(), { state: { answer: answerOf(), problem: { key: 'cloud.common.offline' }, isReading: false, isOff: false } })
    expect(html).toContain('role="alert"')
    expect(plain(html)).toContain('Try again')
    expect(plain(html)).toContain('1 must be fixed')
  })
})

describe('a finding', () => {
  test('its place, how bad and how sure, why, the change with its lines, and three buttons', () => {
    const html = card()
    expect(plain(html)).toBe(
      'src/cart/total.ts:43 Must be fixed sure A basket without a voucher crashes. voucher may be missing, line 43 reads .amount of it. checkout.ts:88 calls it that way. 43 − Old line: return round(sum - voucher.amount) 43 + New line: return round(sum - (voucher?.amount ?? 0)) Take this change over (opens GitHub in a new tab) Let an agent fix it Not a problem',
    )
    expect(html).toContain(`href="${PR_URL}#discussion_r7"`)
    expect(html).toContain('rel="noopener noreferrer"')
    expect(html).toContain('aria-label="Proposed change"')
  })

  test('PRQ-2: names the rule of the team that it breaks, and where it stands', () => {
    expect(plain(card(findingOf({ rule: { text: 'Never use eval', path: 'web/REVIEW.md' } })))).toContain('Breaks the rule “Never use eval” in web/REVIEW.md.')
    expect(card(findingOf({ status: 'closed', rule: { text: 'Never use eval', path: 'REVIEW.md' } }))).not.toContain('data-finding-rule')
  })

  test('only what this person can do, and only where it can be done', () => {
    const reader = card(findingOf(), { onStatus: undefined, onFix: undefined })
    expect(reader).not.toContain('<button')
    expect(reader).not.toContain('data-finding-take')
    expect(plain(reader)).toContain('Open at GitHub')
    expect(card(findingOf(), { onFix: undefined })).toContain('data-finding-take')
    // no comment of its own at the host: there is nothing to press there
    expect(card(findingOf({ url: null }))).not.toContain('data-finding-take')
    const plainCode = card(findingOf({ suggestion: null }))
    expect(plainCode).not.toContain('data-finding-take')
    expect(plain(plainCode)).not.toContain('Old line')
    expect(plain(plainCode)).toContain('Open at GitHub')
    const merged = card(findingOf(), { isOpen: false })
    expect(merged).not.toContain('<button')
    expect(plain(merged)).toContain('Open at GitHub')
  })

  test('one line when a commit solved it, or somebody said that it is no problem', () => {
    const solved = card(findingOf({ status: 'solved', solvedSha: '9f3ab21'.padEnd(40, 'a') }))
    expect(plain(solved)).toBe('src/cart/total.ts:43 Solved in 9f3ab21 A basket without a voucher crashes. Open at GitHub')
    const closed = card(findingOf({ status: 'closed' }))
    expect(plain(closed)).toBe('src/cart/total.ts:43 Not a problem A basket without a voucher crashes. It is a problem after all Open at GitHub')
  })

  test('while an agent works on it nobody else is sent, and its repair and its thread are one press away', () => {
    const works = card(findingOf({ fix: fixOf() }))
    expect(plain(works)).toContain('An agent works on it. Open the thread')
    expect(works).not.toContain('data-finding-give')
    const done = card(findingOf({ fix: fixOf({ state: 'finished', pullRequest: { url: 'https://github.com/acme/shop/pull/215', number: 215, state: 'open', checks: 'passing' } }) }))
    expect(plain(done)).toContain('An agent repaired it: Pull request #215 Open the thread')
    expect(done).not.toContain('data-finding-give')
    for (const state of ['failed', 'stopped', 'finished'] as const) expect(card(findingOf({ fix: fixOf({ state }) }))).toContain('data-finding-give')
    expect(plain(card(findingOf({ fix: fixOf({ state: 'needs_you' }) })))).toContain('The agent has a question.')
  })

  test('strange words stay words', () => {
    const html = card(findingOf({ title: '<img src=x onerror=alert(1)> ' + 'Ü'.repeat(300), reason: '<b>bold</b> \u202e', path: 'src/<script>.ts', url: 'javascript:alert(1)', suggestion: null, fix: fixOf({ link: 'javascript:alert(2)' }) }))
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
    expect(html).not.toContain('javascript:')
    expect(html).toContain('dir="auto"')
  })
})

describe('words', () => {
  test('names from the code stand in the letters of code, and a single backtick is only a sign', () => {
    expect(wordsParts('`name` may be missing, line 3 reads `.trim()`')).toEqual([{ text: 'name', isCode: true }, { text: ' may be missing, line 3 reads ', isCode: false }, { text: '.trim()', isCode: true }])
    expect(wordsParts('It`s <b>text</b>')).toEqual([{ text: 'It`s <b>text</b>', isCode: false }])
    expect(wordsParts('')).toEqual([])
  })

  test('which pull request an address names', () => {
    expect(pullRequestAt(PR_URL)).toEqual({ url: PR_URL, number: 214 })
    expect(pullRequestAt(`${PR_URL}/files?w=1`)).toEqual({ url: PR_URL, number: 214 })
    // PRQ-3: the first page, whatever part of it was opened, on every host
    for (const [page, more] of [
      ['https://gitlab.com/acme/shop/-/merge_requests/7', '/diffs#note_9'],
      ['https://git.example.test/code/group/sub/shop/-/merge_requests/7', '?tab=notes'],
      ['https://dev.azure.com/acme/shop/_git/shop/pullrequest/7', '?_a=files'],
      ['https://dev.azure.com/acme/_git/shop/pullrequest/7', ''],
      ['https://acme.visualstudio.com/Web%20shop/_git/shop/pullrequest/7', ''],
      ['https://bitbucket.org/acme/shop/pull-requests/7', '/_/diff#comment-3'],
      ['https://git.example.test/code/projects/LINE/repos/robot/pull-requests/7', '/overview?commentId=3'],
    ]) expect([page, pullRequestAt(page! + more)]).toEqual([page!, { url: page!, number: 7 }])
    for (const other of ['https://github.com/acme/shop', 'https://github.com/acme/shop/pull/0', 'https://github.com/acme/shop/pull/7x', 'https://gitlab.com/acme/shop/-/merge_requests', 'https://gitlab.com/acme/shop/-/merge_requests/0', 'https://bitbucket.org/acme/shop/src/main', 'javascript:alert(1)', ''])
      expect(pullRequestAt(other)).toBeNull()
  })

  test('PRQ-3: the words of the host: merge requests on GitLab, and its name everywhere', () => {
    const at = 'https://gitlab.com/acme/shop/-/merge_requests/7'
    const says = (url: string, reason: string) => plain(part(answerOf({ review: reviewOf({ status: 'skipped', reason }), findings: [] }), { url }))
    for (const reason of ['closed', 'draft', 'author_left_out', 'fork_left_out', 'fork_unreadable', 'pr_cost_limit']) {
      expect([reason, /pull request|GitHub/i.test(says(at, reason)), /merge request|GitLab/.test(says(at, reason))]).toEqual([reason, false, true])
      expect([reason, /merge request|GitHub|GitLab/i.test(says('https://bitbucket.org/acme/shop/pull-requests/7', reason))]).toEqual([reason, false])
    }
    expect(says('https://bitbucket.org/acme/shop/pull-requests/7', 'fork_unreadable')).toContain('Bitbucket gives the commits of a fork to nobody else.')
    const fix = (url: string, number: number) => plain(card(findingOf({ fix: fixOf({ state: 'finished', pullRequest: { url, number, state: 'open', checks: 'passing' } }) }), { url }))
    expect(fix(at, 12)).toContain('An agent repaired it: Merge request !12')
    expect(fix('https://dev.azure.com/acme/shop/_git/shop/pullrequest/7', 12)).toContain('An agent repaired it: Pull request !12')
    expect(plain(card(findingOf(), { url: at }))).toContain('(opens GitLab in a new tab)')
    expect(plain(part(answerOf({ review: reviewOf({ hostError: 'access_lost' }) }), { url: at }))).toContain('GitLab did not let Nexgile in, or not write.')
  })

  test('PRQ-3: a change that the host cannot commit with a press is not offered for one', () => {
    const several = card(findingOf({ canTake: false }))
    expect(several).not.toContain('data-finding-take')
    expect(plain(several)).toContain('Open at GitHub')
    expect(plain(several)).toContain('New line:')
    expect(card(findingOf({ canTake: true }))).toContain('data-finding-take')
  })

  test('the lines before and after, with their numbers', () => {
    expect(changeLines({ line: 11, startLine: 10, code: 'a\nb', suggestion: 'a\n\nc\n' })).toEqual([
      { kind: 'old', number: 10, text: 'a' }, { kind: 'old', number: 11, text: 'b' }, { kind: 'new', number: 10, text: 'a' }, { kind: 'new', number: 11, text: '' }, { kind: 'new', number: 12, text: 'c' },
    ])
    // an empty proposal takes the lines away, and none shows only the lines
    expect(changeLines({ line: 1, startLine: null, code: 'a', suggestion: '' })).toEqual([{ kind: 'old', number: 1, text: 'a' }])
    expect(changeLines({ line: 1, startLine: null, code: '', suggestion: null })).toEqual([])
  })
})
