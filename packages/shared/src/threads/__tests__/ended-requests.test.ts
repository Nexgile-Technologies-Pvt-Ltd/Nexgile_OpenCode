import { describe, expect, it } from 'bun:test'
import { endedRequest, endsOfBoth, forgetEnded, laterWork, noteEnded, noteOfEnd, requestEndedNote, untoldEnds } from '../ended-requests.ts'
import { threadPrButtons } from '../pull-requests.ts'
import type { ThreadPr, ThreadRecord } from '../types.ts'

const github = 'https://github.com/acme/shop/pull/5'
const gitlab = 'https://gitlab.com/acme/shop/-/merge_requests/5'
const pr = (url: string, state: ThreadPr['state'] = 'merged', number = 5) => ({ number, url, state, repo: 'acme/shop', checks: 'none', review: 'none', at: '' }) as ThreadPr
const thread = (over: Partial<ThreadRecord>) => ({ id: 'thr_1', branch: 'nexgile/x/login', base: 'origin/main', ...over }) as ThreadRecord

describe('what is known of a request that ended', () => {
  it('is kept by its address, changed in place, and forgotten when it is open again', () => {
    const th = thread({ pr: pr(github) })
    expect(untoldEnds(th)).toHaveLength(1)
    noteEnded(th, github, { said: 'merged', later: 'pushed' })
    noteEnded(th, github, { told: true, later: undefined })
    expect(th.endedPrs).toEqual([{ url: github, said: 'merged', told: true }])
    expect(untoldEnds(th)).toEqual([])
    expect(endedRequest(th, gitlab)).toBeUndefined()
    forgetEnded(th, github)
    expect(th.endedPrs).toBeUndefined()
  })

  it('later work counts for the requests that the thread has now, of all its repositories', () => {
    const th = thread({ pr: pr(github), endedPrs: [{ url: gitlab, later: 'pushed' }] })
    expect(laterWork(th)).toBeUndefined()
    th.repos = [{ folder: '/r', worktree: '/w', branch: 'b', base: 'main', pr: pr(gitlab) }] as unknown as NonNullable<typeof th.repos>
    expect(laterWork(th)).toBe('pushed')
    expect(laterWork(th, th.pr)).toBeUndefined()
    // open again, so what was pushed is in it
    th.repos![0]!.pr!.state = 'open'
    expect(laterWork(th)).toBeUndefined()
  })

  it('a thread on a machine of its own: what was said comes from the workspace, what came later from the machine', () => {
    expect(endsOfBoth([{ url: github, said: 'merged', resolves: true, later: 'here' }], [{ url: github, told: true }])).toEqual([{ url: github, said: 'merged', told: true, resolves: true }])
    expect(endsOfBoth(undefined, [{ url: github, later: 'pushed', resolves: true }])).toEqual([{ url: github, later: 'pushed' }])
    expect(endsOfBoth([{ url: github, said: 'closed' }], undefined)).toEqual([{ url: github, said: 'closed' }])
    expect(endsOfBoth(undefined, undefined)).toBeUndefined()
  })

  it('the card offers Create PR for what was pushed since, and only to an idle thread', () => {
    const facts = { pr: pr(github), branch: 'b', pushed: true }
    expect(threadPrButtons({ ...facts, state: 'finished', later: 'pushed' })).toEqual(['create_pr', 'review_pr'])
    expect(threadPrButtons({ ...facts, state: 'finished', later: 'here' })).toEqual(['review_pr'])
    expect(threadPrButtons({ ...facts, state: 'working', later: 'pushed' })).toEqual(['review_pr'])
    expect(threadPrButtons({ ...facts, state: 'resolved', later: 'pushed' })).toEqual(['review_pr'])
  })
})

describe('what the thread is told', () => {
  const note = (over: Partial<Parameters<typeof requestEndedNote>[0]>) => requestEndedNote({ pr: pr(github), branch: 'b', base: 'origin/main', landing: 'pr', ...over })

  it('how its work lands after a merge, by its host and the setting of its project', () => {
    expect(note({})).toContain('then open a new pull request from it as the rules under Pull requests say')
    expect(note({ landing: 'pr_when_asked' })).toContain('open a new pull request only when the person asks for one')
    expect(note({ landing: 'push_branch', opensPullRequest: true })).toContain('then open a new pull request from it')
    expect(note({ landing: 'custom' })).toContain("as the person's words under Pull requests say")
    expect(note({ pr: pr(gitlab) })).toContain('a new merge request is opened from it when your turn ends')
    expect(note({ pr: pr(gitlab), landing: 'push_branch' })).toContain('The person opens a new merge request from your pushed branch with Create PR on your card')
    for (const text of [note({}), note({ pr: pr(gitlab) })]) {
      expect(text).toContain('run `git fetch origin main` and merge `origin/main` into your branch')
      expect(text).not.toContain('origin/origin')
    }
    expect(note({ isWorking: true })).toContain('When nothing is left to do, finish with your report.')
    expect(note({ isLate: true })).toContain('`git log --oneline origin/main..b`')
  })

  it('never to open a closed one again, or another one on its own', () => {
    for (const text of [note({ pr: pr(github, 'closed') }), note({ pr: pr(gitlab, 'closed') })]) {
      expect(text).toContain('was closed without being merged')
      expect(text).toContain('Do not open it again, and open no other')
      expect(text).not.toContain('is opened from it when your turn ends')
    }
  })

  it('where to work, for one of its other repositories', () => {
    const other = pr('https://github.com/acme/api/pull/9', 'merged', 9)
    const th = thread({ pr: pr(github), repos: [{ folder: '/work/api', worktree: '/trees/api', branch: 'nexgile/x/api', base: 'origin/develop', pr: other }] as never })
    const text = noteOfEnd({}, th, other)
    expect(text).toContain('Pull request #9, which is yours, was merged into `develop`')
    expect(text).toContain('`nexgile/x/api`')
    expect(text).toContain('It is for /work/api; work on it in /trees/api.')
    expect(noteOfEnd({}, th, th.pr!)).not.toContain('/work/api')
  })
})
