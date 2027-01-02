/** #2305: the names that a project's threads give their branches, where a company has a rule for them. */
import { describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { branchFromPattern, branchNamesExample, branchNamesProblem, isBranchName, ticketOfThread } from '../branch-names.ts'
import { applyProjectThreadSettingsPatch, projectThreadSettings } from '../project-settings.ts'
import { threadBranch } from '../worktrees.ts'

const thread = { threadId: 'thr_9f8e7d6c5b4a', title: 'Take the voucher off once' }
const named = (pattern: string, more: Partial<Parameters<typeof threadBranch>[1]> = {}, ordinal?: number) => threadBranch('proj_1a2b3c4d', { ...thread, pattern, ...more }, ordinal)

describe('the name of a branch', () => {
  it('is as the project says', () => {
    expect(named('feature/{title}')).toBe('feature/take-the-voucher-off-once')
    expect(named('feature/{ticket}-{title}', { ticket: 'ABC-12' })).toBe('feature/ABC-12-take-the-voucher-off-once')
    expect(named('{ticket}/{title}', { ticket: 'ABC-12' })).toBe('ABC-12/take-the-voucher-off-once')
    expect(named('agents/{project}/{thread}')).toBe('agents/1a2b3c4d/9f8e7d6c')
    expect(named('{title}_{ticket}', { ticket: '42' })).toBe('take-the-voucher-off-once_42')
  })
  it('leaves out a ticket that there is not, with the mark beside it', () => {
    expect(['feature/{ticket}-{title}', '{ticket}/{title}', '{title}_{ticket}', 'x/{ticket}/{title}', '{ticket}.{title}'].map(pattern => named(pattern))).toEqual([
      'feature/take-the-voucher-off-once', 'take-the-voucher-off-once', 'take-the-voucher-off-once', 'x/take-the-voucher-off-once', 'take-the-voucher-off-once',
    ])
  })
  it('says a ticket once, also where the title begins with it', () => {
    const of = (title: string, ticket: string, pattern = 'feature/{ticket}-{title}') => named(pattern, { title, ticket })
    expect(of('ABC-12: Take it off', 'ABC-12')).toBe('feature/ABC-12-take-it-off')
    expect(of('Take it off (#12), all 12 of them', '12')).toBe('feature/12-take-it-off-all-12-of-them')
    expect(of('AB#12 Take it off', '12')).toBe('feature/12-take-it-off')
    expect(of('ABC-12', 'ABC-12')).toBe('feature/ABC-12-abc-12')
    expect(of('ABC-123 after ABC-12', 'ABC-12')).toBe('feature/ABC-12-abc-123-after')
    expect(of('ABC-12: Take it off', 'ABC-12', 'feature/{title}')).toBe('feature/abc-12-take-it-off')
  })
  it('is another one for each thread of one title', () => {
    expect([2, 99, 100].map(n => named('feature/{title}', {}, n))).toEqual(['feature/take-the-voucher-off-once-2', 'feature/take-the-voucher-off-once-99', 'feature/take-the-voucher-off-once-9f8e7d6c'])
    expect([2, 100].map(n => named('a/{thread}', {}, n))).toEqual(['a/9f8e7d6c-2', 'a/9f8e7d6c-9f8e7d6c'])
  })
  it('keeps the English words of a title in other letters, and its own characters without them', () => {
    expect(named('feature/{title}', { title: '商品案内.html を作成', branchWords: 'product guide' })).toBe('feature/product-guide')
    expect(named('feature/{title}', { title: '商品案内.html を作成' })).toBe('feature/html-9f8e7d6c')
  })
  it('is as before without a choice', () => {
    expect(threadBranch('proj_1a2b3c4d', { ...thread, ticket: 'ABC-12' })).toBe('nexgile/thread-1a2b3c4d/take-the-voucher-off-once')
  })
})

describe('what a project may say', () => {
  it('names what is wrong', () => {
    expect(['feature/{titel}', 'feature/x', 'feature/{ticket}', '{project}', '-{title}', 'a b/{title}', 'a//{title}', '{title}.lock', 'x/{title}/', '$(x)/{title}', 'a..b/{title}', `${'x'.repeat(120)}{title}`, '{title', "it's/{title}"].map(branchNamesProblem)).toEqual([
      'unknown_part', 'same', 'same', 'same', 'not_a_name', 'not_a_name', 'not_a_name', 'not_a_name', 'not_a_name', 'not_a_name', 'not_a_name', 'not_a_name', 'same', 'not_a_name',
    ])
    expect(['feature/{title}', '{ticket}-{title}', 'users/Anna.K/{thread}', 'équipe/{title}', 'nexgile/{project}/{title}', '#{ticket}-{title}'].map(branchNamesProblem)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined])
  })
  it('and Git takes every name that we call one', () => {
    const git = (name: string) => { try { execFileSync('git', ['check-ref-format', '--branch', name], { stdio: 'ignore' }); return true } catch { return false } }
    for (const name of ['feature/a', 'a.b/c', 'a.lock', '.a', 'a/.b', 'a/b.lock/c', 'a..b', 'a@{b', '@', 'HEAD', '-a', 'a/', '/a', 'a//b', 'a b', 'a~', 'a^', 'a:b', 'a?', 'a*', 'a[', 'a\\b', 'ü/ö', 'a.', 'a-', '#4-x']) {
      if (isBranchName(name)) expect({ name, git: git(name) }).toEqual({ name, git: true })
    }
    expect(isBranchName('ü/ö') && isBranchName('#4-x') && isBranchName('a-')).toBe(true)
  })
  it('is saved when it is right, and taken back', () => {
    const saved = applyProjectThreadSettingsPatch({}, { branchNames: ' feature/{ticket}-{title} ' })
    expect(projectThreadSettings({ threadSettings: saved }).branchNames).toBe('feature/{ticket}-{title}')
    expect(projectThreadSettings({ threadSettings: applyProjectThreadSettingsPatch(saved, { branchNames: null }) }).branchNames).toBeNull()
    expect(() => applyProjectThreadSettingsPatch({}, { branchNames: 'feature/x' })).toThrow()
    expect(projectThreadSettings({ threadSettings: { branchNames: 'feature/x' } }).branchNames).toBeNull()
  })
  it('has an example with a ticket and one without', () => {
    expect(branchNamesExample('feature/{ticket}-{title}', 'a-title')).toEqual({ withTicket: 'feature/ABC-123-a-title', without: 'feature/a-title' })
    expect(branchFromPattern('x/{title}', { title: 'a', thread: 'b', project: 'c' })).toBe('x/a')
  })
})

describe('the ticket of a thread', () => {
  it('is that of its work item, else the first key in its title or task, else the number of an issue', () => {
    expect(ticketOfThread({ title: 'OTHER-1: x', workItem: { key: 'NEX-12' } })).toBe('NEX-12')
    expect(ticketOfThread({ title: 'ABC-7: take it off', task: 'As in DEF-9' })).toBe('ABC-7')
    expect(ticketOfThread({ title: 'Take it off', task: 'The person says: repair PAY2-1203, please' })).toBe('PAY2-1203')
    expect(ticketOfThread({ title: 'Take it off (#42)' })).toBe('42')
    expect(ticketOfThread({ title: 'AB#77 take it off' })).toBe('77')
  })
  it('is no word that only looks like one', () => {
    expect(ticketOfThread({ title: 'Read UTF-8 and SHA-256 files', task: 'ISO-8601 dates, see x#4 and feature/ABC-1-x' })).toBeUndefined()
    expect(ticketOfThread({ title: 'Take it off', task: '' })).toBeUndefined()
  })
})
