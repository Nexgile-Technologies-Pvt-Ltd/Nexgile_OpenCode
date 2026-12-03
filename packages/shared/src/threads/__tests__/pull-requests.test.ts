/**
 * THR-15 (#156): how threads land their work and the PR card's buttons.
 */
import { describe, expect, it } from 'bun:test'
import {
  isPrAddress,
  isThreadPrButton,
  prBaseBranch,
  projectLanding,
  prRepoOf,
  THREAD_PR_BUTTON_KEYS,
  THREAD_PR_BUTTONS,
  threadLandingReminder,
  threadPrBody,
  threadPrButtons,
  threadPrInstruction,
  threadPrStatusKeys,
  threadPullRequestRules,
} from '../pull-requests.ts'
import { buildThreadFirstMessage } from '../thread-prompt.ts'
import type { ThreadPr } from '../types.ts'
import en from '../../i18n/locales/en.json'

const pr = (over: Partial<ThreadPr> = {}): ThreadPr => ({
  number: 7,
  url: 'https://github.com/acme/shop/pull/7',
  repo: 'acme/shop',
  state: 'open',
  checks: 'none',
  review: 'none',
  mergeable: 'mergeable',
  at: '2026-11-10T00:00:00.000Z',
  ...over,
})

describe('projectLanding', () => {
  it('reads the Project settings choice, else the THR-02 tick, else Open a pull request', () => {
    expect(projectLanding({})).toEqual({ landing: 'pr' })
    expect(projectLanding({ threadsOpenPullRequests: false })).toEqual({ landing: 'pr_when_asked' })
    expect(projectLanding({ threadsOpenPullRequests: false, threadSettings: { landing: 'push_branch' } })).toEqual({ landing: 'push_branch' })
    expect(projectLanding({ threadSettings: { landing: 'custom', landingPrompt: '  Draft PRs only.  ' } })).toEqual({ landing: 'custom', landingPrompt: 'Draft PRs only.' })
  })

  it('reads My own landing prompt with no words as the default', () => {
    expect(projectLanding({ threadSettings: { landing: 'custom', landingPrompt: '   ' } })).toEqual({ landing: 'pr' })
    expect(projectLanding({ threadSettings: { landing: 'custom' } })).toEqual({ landing: 'pr' })
  })
})

describe('threadPullRequestRules', () => {
  const where = { branch: 'nexgile/thread-abcd1234/fix-login', base: 'origin/main' }

  it('names the branch, the base and how to open a PR, and never merge, force-push or push to the base', () => {
    const rules = threadPullRequestRules({ ...where, landing: 'pr' })
    expect(rules).toContain('## Pull requests')
    expect(rules).toContain('from `nexgile/thread-abcd1234/fix-login` into `main`')
    expect(rules).toContain('gh pr create --base main --head nexgile/thread-abcd1234/fix-login')
    expect(rules).toContain('You may also open one on your own for a bug fix')
    expect(rules).toContain('Never merge a pull request on your own, never force-push, and never push to `main`')
    expect(rules).toContain('Merge it button')
  })

  it('words each landing', () => {
    expect(threadPullRequestRules({ ...where, landing: 'pr_when_asked' })).toContain('Open a pull request only when the person asks for one')
    expect(threadPullRequestRules({ ...where, landing: 'push_branch' })).toContain('"Push the branch, no pull request"')
    expect(threadPullRequestRules({ ...where, landing: 'push_branch' })).toContain('Create PR on your card')
    const custom = threadPullRequestRules({ ...where, landing: 'custom', landingPrompt: 'Open draft PRs.\nLabel them wip.' })
    expect(custom).toContain('  > Open draft PRs.\n  > Label them wip.')
    expect(custom).toContain('whatever it says, never merge a pull request on your own')
  })

  it('HND-02: with a title prefix, the gh command and a rule say the PR title starts with it; without one, nothing changes', () => {
    const rules = threadPullRequestRules({ ...where, landing: 'pr', titlePrefix: 'NEX-12: ' })
    expect(rules).toContain('--title "NEX-12: <what it changes>"')
    expect(rules).toContain('- The title of every pull request you open starts with "NEX-12: ", as your task says.')
    expect(rules).toContain('Never merge a pull request on your own')
    const plain = threadPullRequestRules({ ...where, landing: 'pr' })
    expect(plain).toContain('--title "<what it changes>"')
    expect(plain).not.toContain('The title of every pull request')
  })

  it('repeats every landing but "only when I ask" as the reminder', () => {
    expect(threadLandingReminder({ landing: 'pr' })).toContain('"Open a pull request"')
    expect(threadLandingReminder({ landing: 'push_branch' })).toContain('"Push the branch, no pull request"')
    expect(threadLandingReminder({ landing: 'custom', landingPrompt: 'Draft\nonly' })).toContain('"Draft only"')
    expect(threadLandingReminder({ landing: 'pr_when_asked' })).toBeUndefined()
  })

  it('goes in the first message of a thread with a worktree, with the reminder as its last line', () => {
    const message = buildThreadFirstMessage({
      projectName: 'Shop',
      title: 'Fix login',
      task: 'Fix it',
      folder: '/w/thread-shop-1',
      worktree: { ...where, trailer: 'Nexgile-Thread: a/b' },
      landing: { landing: 'push_branch' },
    })
    expect(message).toContain('## Pull requests')
    expect(message.indexOf('## Pull requests')).toBeLessThan(message.indexOf('## Your report'))
    expect(message.trim().split('\n').at(-1)).toStartWith('How your work lands, as the person chose')
  })

  it('is left out of a Chat thread and a thread in the folder itself', () => {
    const chat = buildThreadFirstMessage({ projectName: 'S', title: 'T', task: 'x', folder: '/f', mode: 'chat', worktree: { ...where, trailer: 't' }, landing: { landing: 'pr' } })
    const folder = buildThreadFirstMessage({ projectName: 'S', title: 'T', task: 'x', folder: '/f', landing: { landing: 'pr' } })
    expect(chat).not.toContain('## Pull requests')
    expect(folder).not.toContain('## Pull requests')
    expect(folder).not.toContain('How your work lands')
  })
})

describe('threadPrButtons', () => {
  it('offers Create PR only to an idle thread whose branch is pushed with no PR', () => {
    expect(threadPrButtons({ state: 'finished', branch: 'b', pushed: true })).toEqual(['create_pr'])
    expect(threadPrButtons({ state: 'finished', branch: 'b', pushed: false })).toEqual([])
    expect(threadPrButtons({ state: 'working', branch: 'b', pushed: true })).toEqual([])
    expect(threadPrButtons({ state: 'finished', pushed: true })).toEqual([])
  })

  it('changes with the PR state', () => {
    expect(threadPrButtons({ state: 'finished', pr: pr() })).toEqual(['merge_it', 'review_pr'])
    expect(threadPrButtons({ state: 'finished', pr: pr({ checks: 'failing' }) })).toEqual(['fix_ci', 'merge_it', 'review_pr'])
    expect(threadPrButtons({ state: 'finished', pr: pr({ mergeable: 'conflicting', checks: 'failing' }) })).toEqual(['resolve_conflicts', 'fix_ci', 'review_pr'])
    expect(threadPrButtons({ state: 'finished', pr: pr({ review: 'changes_requested' }) })).toEqual(['address_comments', 'merge_it', 'review_pr'])
    expect(threadPrButtons({ state: 'finished', pr: pr({ state: 'draft' }) })).toEqual(['review_pr'])
    expect(threadPrButtons({ state: 'finished', pr: pr({ state: 'merged' }) })).toEqual(['review_pr'])
    expect(threadPrButtons({ state: 'finished', pr: pr({ state: 'closed', checks: 'failing' }) })).toEqual(['review_pr'])
    expect(threadPrButtons({ state: 'resolved', pr: pr({ checks: 'failing' }) })).toEqual(['review_pr'])
  })

  it('has a label and a hint for every button, in en.json', () => {
    const strings = en as Record<string, string>
    for (const button of THREAD_PR_BUTTONS) {
      expect(strings[THREAD_PR_BUTTON_KEYS[button].label]).toBeTruthy()
      expect(strings[THREAD_PR_BUTTON_KEYS[button].hint]).toBeTruthy()
    }
    for (const key of threadPrStatusKeys(pr({ checks: 'failing', review: 'changes_requested', mergeable: 'conflicting' }))) expect(strings[key]).toBeTruthy()
  })
})

describe('the PR card', () => {
  it('sends each instruction for its PR, naming the base', () => {
    expect(threadPrInstruction('resolve_conflicts', pr(), 'origin/main')).toContain('merge `main` into your branch')
    expect(threadPrInstruction('fix_ci', pr(), undefined)).toContain('Fix the failing checks on pull request #7')
    expect(threadPrInstruction('address_comments', pr(), 'main')).toContain('review comments on pull request #7')
    expect(threadPrInstruction('merge_it', pr(), 'main')).toContain('gh pr merge 7')
    expect(threadPrInstruction('review_pr', pr(), 'main')).toBeUndefined()
  })

  it('says the state, then checks, review and a conflict', () => {
    expect(threadPrStatusKeys(pr())).toEqual(['threads.pr.state.open'])
    expect(threadPrStatusKeys(pr({ checks: 'passing', review: 'approved' }))).toEqual(['threads.pr.state.open', 'threads.pr.checks.passing', 'threads.pr.review.approved'])
    expect(threadPrStatusKeys(pr({ state: 'merged', mergeable: 'conflicting' }))).toEqual(['threads.pr.state.merged'])
  })

  it('reads addresses and bases', () => {
    expect(prRepoOf('https://github.com/acme/shop/pull/7')).toBe('acme/shop')
    expect(prRepoOf('https://ghe.example.com/a/b/pull/1/files')).toBe('a/b')
    expect(isPrAddress('https://github.com/acme/shop/pull/7')).toBe(true)
    expect(isPrAddress('javascript:alert(1)')).toBe(false)
    expect(isPrAddress('https://github.com/acme/shop/issues/7')).toBe(false)
    expect(prBaseBranch('origin/release/2.0')).toBe('release/2.0')
    expect(isThreadPrButton('merge_it')).toBe(true)
    expect(isThreadPrButton('delete_repo')).toBe(false)
  })

  it('writes the Create PR body from the last report', () => {
    const body = threadPrBody({ title: 'Fix login', lastReport: { at: 'x', report: { outcome: 'finished', summary: 'Login works again.', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } } })
    expect(body).toBe('Login works again.\n\nOpened by Nexgile OpenCode from the thread "Fix login".')
  })

  it('HND-02: a work item thread\'s Create PR body names the item before the "Opened by" line', () => {
    const body = threadPrBody({
      title: 'NEX-12: Fix login',
      workItem: { id: 'wi_1', key: 'NEX-12', url: 'https://app.example.test/items/NEX-12', runId: 'run_1' },
      lastReport: { at: 'x', report: { outcome: 'finished', summary: 'Login works again.', asked: '', did: '', assumed: [], couldNotReach: [], doneWhen: [] } },
    })
    expect(body).toBe('Login works again.\n\nWork item: [NEX-12](https://app.example.test/items/NEX-12)\n\nOpened by Nexgile OpenCode from the thread "NEX-12: Fix login".')
  })
})
