/** PRQ-3: a comment speaks the words of its host, and promises nothing that its people do not have there. */
import { describe, expect, test } from 'bun:test'
import { findingIn, findingMark, fixMark, SUMMARY_MARK } from '../../host.ts'
import { checkState, fileComment, findingComment, fixAnswer, fixRefusal, reasonWords, reviewWords, solvedComment, summaryComment, type FindingWords, type SummaryInput } from '../../texts.ts'
import { withoutQuickActions } from '@nexgile/shared/threads/quick-actions'
import { productOf, wordsOfHost, type ReviewProduct } from '../words.ts'

const PRODUCTS: ReviewProduct[] = ['github', 'gitlab', 'azure_devops', 'bitbucket_cloud', 'bitbucket_server']
const OTHERS = PRODUCTS.slice(1)
const SHA = '9f3ab21c'.padEnd(40, '0')
const ID = '0190a000-0000-7000-8000-000000000001'
const F: FindingWords = {
  id: ID, path: 'src/größe und maß.ts', line: 41, startLine: null, severity: 'must', category: 'correctness', certainty: 'sure', title: 'An empty order crashes', reason: 'It is missing for an order without lines.',
  failure: 'total([]) throws.', suggestion: 'const first = 0', code: 'const first = 1', rule: null, rulePath: null,
}
const summary = (product: ReviewProduct, more: Partial<SummaryInput> = {}): string =>
  summaryComment({ headSha: SHA, says: 'Adds up the orders.', counts: { must: 1, should: 0, note: 0, solved: 0, files: 3, filesRead: 2 } as SummaryInput['counts'], open: [{ ...F, url: null }], solved: [], notRead: [{ path: 'big.ts', why: 'room' }], moreFiles: false, missing: null, url: null, ...more }, wordsOfHost(product))
const REASONS = ['cost_limit', 'day_cost_limit', 'budget_ended', 'interrupted', 'internal', 'closed', 'draft', 'author_left_out', 'fork_left_out', 'stranger_left_out', 'fork_unreadable', 'pr_cost_limit', 'repository_day_limit', 'repository_month_limit']

test('which of the hosts a repository is on', () => {
  expect(productOf({ provider: 'github', htmlUrl: null })).toBe('github')
  expect(productOf({ provider: 'gitlab', htmlUrl: 'https://git.acme.test/a/b' })).toBe('gitlab')
  expect(productOf({ provider: 'azure_devops', htmlUrl: null })).toBe('azure_devops')
  expect(productOf({ provider: 'bitbucket', htmlUrl: 'https://bitbucket.org/acme/shop' })).toBe('bitbucket_cloud')
  for (const htmlUrl of ['https://bitbucket.org.evil.test/a/b', 'https://bitbucket.acme.test/projects/A/repos/b', null]) expect(productOf({ provider: 'bitbucket', htmlUrl })).toBe('bitbucket_server')
})

describe('on every host', () => {
  for (const product of PRODUCTS) {
    const h = wordsOfHost(product)
    const all = [
      findingComment(F, h), findingComment({ ...F, startLine: 39 }, h), fileComment(F, h), solvedComment(F, SHA, h), summary(product), summary(product, { missing: reasonWords('internal', h) }), reviewWords(SHA, 2, h), fixRefusal(7, 'You may only read', h),
      fixAnswer(7, { state: 'finished', link: 'https://app.test/t', pullRequest: { url: 'https://git.test/9', number: 9, state: 'open', checks: 'none' }, error: null }, h),
      ...REASONS.map((reason) => reasonWords(reason, h)), ...['queued', 'running', 'failed', 'skipped', 'canceled'].map((status) => JSON.stringify(checkState({ status, reason: 'interrupted', counts: null }, '', h))),
    ]
    test(`${product}: nothing in a text is the word of another host`, () => {
      const said = all.join('\n')
      expect(said).not.toContain('{again}')
      for (const other of PRODUCTS) if (wordsOfHost(other).name !== h.name) expect(said).not.toContain(wordsOfHost(other).name)
      if (h.request === 'merge request') expect(said.toLowerCase()).not.toContain('pull request')
      else expect(said).not.toContain('merge request')
      // only GitHub has a button for a check
      expect(said.includes('runs this check again')).toBe(product === 'github')
      expect(said.includes('presses Review again in Nexgile')).toBe(product !== 'github')
    })
    test(`${product}: the finding is found again by its mark, also when code beside it holds one, and only by that`, () => {
      const stranger = '0190a000-0000-7000-8000-00000000dead'
      for (const other of PRODUCTS) {
        const quoted = wordsOfHost(other).hidden(findingMark(stranger))
        for (const text of [findingComment({ ...F, suggestion: quoted, reason: quoted }, h), fileComment({ ...F, code: `a\n${quoted}\nb`, suggestion: quoted }, h), solvedComment({ ...F, reason: quoted }, SHA, h)]) expect(findingIn(text)).toBe(ID)
      }
      expect(findingIn(summary(product))).toBeNull()
      expect(findingIn(fixRefusal(7, 'x', h))).toBeNull()
      expect(summary(product)).toStartWith(h.hidden(SUMMARY_MARK))
      expect(fixRefusal(7, 'x', h)).toContain(h.hidden(fixMark(7)))
    })
    test(`${product}: no HTML where it would be read as text, and no fold that a host does not know`, () => {
      expect(/<details>|<sub>/.test(all.join('\n'))).toBe(h.hasHtml)
      if (product.startsWith('bitbucket')) expect(all.join('\n')).not.toContain('<')
      // what the fold would hide is there all the same
      expect(summary(product)).toContain('- `big.ts`: there was no room for it')
    })
    test(`${product}: the summary fits`, () => {
      const open = Array.from({ length: 60 }, (_, i) => ({ ...F, id: String(i), line: i + 1, url: null, reason: 'r'.repeat(1_900), failure: 'f'.repeat(1_900) }))
      const text = summary(product, { open })
      expect(text.length).toBeLessThan(product.startsWith('bitbucket') ? 32_768 : 65_536)
      expect(text.split('<details>').length).toBe(text.split('</details>').length)
    })
  }
})

describe('a change that a person takes over with one press', () => {
  const one = { ...F, suggestion: 'a\nb' }
  const three = { ...one, startLine: 39 }
  const fences = (text: string) => [...text.matchAll(/^`{3,}(.*)$/gm)].map((m) => m[1]).filter(Boolean)
  test('one line: every host has it, each in its own form', () => {
    expect(PRODUCTS.map((p) => fences(findingComment(one, wordsOfHost(p))))).toEqual([['suggestion'], ['suggestion:-0+0'], ['suggestion'], ['suggestion'], ['suggestion']])
  })
  test('several lines: Bitbucket has none, and shows the change as code', () => {
    expect(PRODUCTS.map((p) => fences(findingComment(three, wordsOfHost(p))))).toEqual([['suggestion'], ['suggestion:-2+0'], ['suggestion'], [], []])
    for (const p of ['bitbucket_cloud', 'bitbucket_server'] as const) expect(findingComment(three, wordsOfHost(p))).toContain('Proposed instead:\n\n```\na\nb\n```')
  })
  test('where a comment stands only at one line, it says which lines it means', () => {
    expect(PRODUCTS.filter((p) => findingComment(three, wordsOfHost(p)).includes('lines 39 to 41'))).toEqual(['bitbucket_server'])
    for (const p of PRODUCTS) expect(findingComment(one, wordsOfHost(p))).not.toContain(' to 41')
  })
  test('GitLab takes at most 100 lines above', () => {
    const at = (startLine: number) => fences(findingComment({ ...one, line: 200, startLine }, wordsOfHost('gitlab')))
    expect([at(100), at(99)]).toEqual([['suggestion:-100+0'], []])
  })
})

describe('GitLab does nothing that a comment says', () => {
  const h = wordsOfHost('gitlab')
  /** The lines that GitLab would read as a command: outside of code, with `/` first. */
  const commands = (text: string) => text.replace(/^```[^\n]*\n[\s\S]*?^```[^\S\n]*$/gm, '').split('\n').filter((line) => /^\s*\/[a-z]/i.test(line))
  const evil = '/merge\n/approve\n  /close\n/label ~x'
  test('in none of the texts, whoever wrote it', () => {
    const f = { ...F, title: evil, reason: evil, failure: evil, suggestion: evil, code: evil }
    const texts = [
      findingComment(f, h), findingComment({ ...f, suggestion: '```\n/merge\n```\n/approve' }, h), fileComment(f, h), solvedComment(f, SHA, h), fixRefusal(1, evil, h), summary('gitlab', { says: evil, open: [{ ...f, url: null }], solved: [evil], notRead: [{ path: '/merge', why: 'room' }], missing: evil }),
      fixAnswer(1, { state: 'failed', link: null, pullRequest: null, error: { code: 'thread_failed', message: evil } }, h), findingComment({ ...f, suggestion: '````\n/merge' }, h), fileComment({ ...f, code: '```' + '\n/merge\n' + '```\n/approve' }, h),
    ]
    for (const text of texts) expect(commands(text)).toEqual([])
  })
  test('a proposed change stays as it is: a line that begins with a slash is code there', () => {
    expect(findingComment({ ...F, suggestion: '/users/me' }, h)).toContain('```suggestion:-0+0\n/users/me\n```')
    // with a fence in it GitLab would read the rest: it is shown, and made harmless
    expect(findingComment({ ...F, suggestion: '```\n/merge\n```' }, h)).not.toContain('suggestion:')
  })
  test('text that begins with a slash and is no word is left alone', () => {
    expect(withoutQuickActions('a / b\n/ 2\n//x\nsee /merge')).toBe('a / b\n/ 2\n//x\nsee /merge')
    expect(withoutQuickActions('/merge')).toBe('/\u200bmerge')
  })
})

test('the other hosts have no number of a check, so their line says it in one sentence', () => {
  for (const product of OTHERS) {
    const h = wordsOfHost(product)
    const line = checkState({ status: 'skipped', reason: 'repository_month_limit', counts: null, finishedAt: new Date('2026-12-31T10:00:00Z') }, '', h).line!
    expect(line).toStartWith('Not reviewed. The reviews of this repository have used up')
    expect(line).toContain('1 January 2027')
    expect(line.length).toBeLessThanOrEqual(255)
  }
})
