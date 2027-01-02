/**
 * THR-15 (#156): how threads land their work and the PR card's buttons.
 */
import { describe, expect, it } from 'bun:test'
import {
  THREAD_PR_SIGNATURE,
  isAzurePullRequestUrl,
  isMergeRequestUrl,
  isPrAddress,
  isThreadPrButton,
  prBaseBranch,
  projectLanding,
  prRepoOf,
  READ_ONLY_COPY_REASON,
  THREAD_PR_BUTTON_KEYS,
  THREAD_PR_BUTTONS,
  landingForReviewer,
  landingOfThread,
  threadLandingReminder,
  threadPrBody,
  withLaterWork,
  threadPrButtons,
  threadPrInstruction,
  threadPrLabelKeys,
  threadPrStatusKeys,
  threadPullRequestRules,
  requestHostOf,
  requestListKey,
  requestName,
  requestNumber,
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

describe('RPO-17: a read-only copy of uploaded code', () => {
  const where = { branch: 'nexgile/thread-abcd1234/fix-login', base: 'origin/main', requests: 'none' } as const

  it('says that nothing can be pushed and why, whatever the project\'s landing is, and how the work is handed over', () => {
    for (const landing of ['pr', 'pr_when_asked', 'push_branch', 'custom'] as const) {
      const rules = threadPullRequestRules({ ...where, landing, landingPrompt: 'Push to main.', titlePrefix: 'NEX-12: ' })
      expect(rules.split('\n')[0]).toBe('## Pull requests')
      expect(rules).toContain(READ_ONLY_COPY_REASON)
      expect(rules).toContain('git format-patch --stdout <the commit you started from>..nexgile/thread-abcd1234/fix-login')
      expect(rules).not.toMatch(/gh pr|git push -u|Push to main|NEX-12/)
      expect(threadLandingReminder({ landing, landingPrompt: 'Push to main.', requests: 'none' })).toBe(`How your work lands: ${READ_ONLY_COPY_REASON} Commit it on your own branch, never push, and give it to the person as a patch, as the rules under Pull requests say.`)
    }
  })

  it('has no request that a button could ask about', () => {
    expect(THREAD_PR_BUTTONS.map(action => threadPrInstruction(action, { number: 7 }, 'main', 'none'))).toEqual(THREAD_PR_BUTTONS.map(() => undefined))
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

  it('brings the branch up to date before the last push, on every host: two branches can add the same class without a conflict (#1111)', () => {
    for (const requests of ['agent', 'gitlab'] as const) {
      const rules = threadPullRequestRules({ branch: 'nexgile/thread-1/x', base: 'origin/develop', landing: 'pr', requests })
      expect(rules).toContain('run `git fetch origin develop`. When `origin/develop` has commits that your branch lacks, merge it into your branch')
      expect(rules).toContain('never force-push')
    }
    // nothing is pushed from a read-only copy
    expect(threadPullRequestRules({ branch: 'nexgile/thread-1/x', base: 'origin/develop', landing: 'pr', requests: 'none' })).not.toContain('git fetch')
  })

  /** After a colleague's wish at the preview the description of the pull request said the half of what it changed (LST-1 with a real model). */
  it('keeps the title and the body of its pull request true, where it writes them itself', () => {
    const keeps = (more: object) => threadPullRequestRules({ branch: 'nexgile/thread-1/fix', base: 'origin/main', landing: 'pr', ...more }).includes('gh pr edit <number>')
    for (const landing of ['pr', 'pr_when_asked', 'push_branch', 'custom'] as const) expect([landing, keeps({ landing })]).toEqual([landing, true])
    for (const requests of ['gitlab', 'azure_devops', 'bitbucket', 'none'] as const) expect([requests, keeps({ requests })]).toEqual([requests, false])
    // it is somebody else's there
    expect(keeps({ onto: 'feature/rounding' })).toBe(false)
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

describe('landingOfThread: a run started with "Open a pull request when done"', () => {
  const where = { branch: 'nexgile/thread-abcd1234/fix-login', base: 'origin/main' }
  const settings = (landing: string, landingPrompt?: string) => ({ threadSettings: { landing, ...(landingPrompt ? { landingPrompt } : {}) } }) as never
  const asked = { opensPullRequest: true } as const

  it("is the project's landing for a thread whose run did not ask for one", () => {
    expect(landingOfThread(settings('push_branch'), {})).toEqual({ landing: 'push_branch' })
    expect(landingOfThread(settings('custom', 'Draft PRs only.'), {})).toEqual({ landing: 'custom', landingPrompt: 'Draft PRs only.' })
  })

  it('opens one where the project waits to be asked or only pushes, and says why', () => {
    for (const landing of ['pr', 'pr_when_asked', 'push_branch']) {
      const mine = landingOfThread(settings(landing), asked)
      expect(mine).toEqual({ landing: 'pr', opensPullRequest: true })
      const rules = threadPullRequestRules({ ...where, ...mine })
      expect(rules).toContain('The person started this run with "Open a pull request when done": open it when your work is ready, without asking first.')
      expect(rules).toContain('gh pr create --base main')
      expect(threadLandingReminder(mine)).toStartWith('How your work lands: the person started this run with "Open a pull request when done". When it is ready, push your branch and open the pull request')
      expect(landingForReviewer({ ...where, ...mine })).toContain('opens a pull request from it into `main`')
    }
    expect(landingOfThread({ threadsOpenPullRequests: false }, asked).landing).toBe('pr')
  })

  it("keeps the person's own words, but not where they say to push nothing or to open none", () => {
    const mine = landingOfThread(settings('custom', 'One commit that starts with "FREEZE: ".\nDo not push and open no pull request.'), asked)
    expect(mine.landing).toBe('custom')
    for (const requests of [undefined, 'gitlab'] as const) {
      const rules = threadPullRequestRules({ ...where, ...mine, ...(requests ? { requests } : {}) })
      expect(rules).toContain('  > One commit that starts with "FREEZE: ".')
      expect(rules).toContain('The person started this run with "Open a pull request when done": when your work is ready,')
      expect(rules).toContain('also where the words above say not to push or to open none')
      expect(rules).not.toContain('with Create PR on your card')
      const reminder = threadLandingReminder({ ...mine, ...(requests ? { requests } : {}) })!
      expect(reminder).toContain(requests ? 'the merge request is opened from it when your turn ends' : 'open the pull request')
      expect(reminder).toContain('"One commit that starts with "FREEZE: ". Do not push and open no pull request."')
    }
    expect(landingForReviewer({ ...where, ...mine })).toEndWith('; but the user started this run so that it pushes that branch and opens a pull request from it into `main`')
  })

  it('still hands over a patch where nothing can be pushed', () => {
    const mine = { ...landingOfThread(settings('push_branch'), asked), requests: 'none' } as const
    expect(threadPullRequestRules({ ...where, ...mine })).toContain(READ_ONLY_COPY_REASON)
    expect(threadLandingReminder(mine)).toContain(READ_ONLY_COPY_REASON)
  })
})

describe('DOR-9: commits onto the branch of an open pull request', () => {
  const where = { branch: 'nexgile/thread-1/round', base: 'origin/feature/rounding' }
  const landing = (config: Parameters<typeof landingOfThread>[0] = {}) => landingOfThread(config, { landsOn: { branch: 'feature/rounding' } })

  it('says which push, what to do when the host refuses it, and what never', () => {
    const rules = threadPullRequestRules({ ...where, ...landing() })
    expect(rules).toContain('`git push origin nexgile/thread-1/round:feature/rounding`')
    expect(rules).toContain('Open no other pull request while that works')
    expect(rules).toContain('run `git fetch origin feature/rounding`')
    expect(rules).toContain('`git push -u origin nexgile/thread-1/round`')
    expect(rules).toContain('gh pr create --base feature/rounding --head nexgile/thread-1/round')
    expect(rules).toContain(`"${THREAD_PR_SIGNATURE}"`)
    expect(rules).toContain('Never merge a pull request, never force-push, and push to no branch but these two.')
    expect(rules).not.toContain('gh pr merge')
    const reminder = threadLandingReminder(landing())
    expect(reminder).toContain('put your commits onto `feature/rounding`')
  })

  it('names the request as its host does, and leaves opening one to the app there', () => {
    const rules = threadPullRequestRules({ ...where, ...landing(), requests: 'gitlab' })
    expect(rules).toContain('a merge request that is open already')
    expect(rules).toContain('the merge request from it into `feature/rounding` is opened then')
    expect(rules).not.toContain('gh pr')
    expect(threadLandingReminder({ ...landing(), requests: 'gitlab' })).toContain('the branch of the merge request that is open already')
  })

  it('goes before what the project does with its threads, but keeps the person\'s own words about commits', () => {
    expect(landing({ threadSettings: { landing: 'pr_when_asked' } } as never)).toEqual({ landing: 'pr', opensPullRequest: true, onto: 'feature/rounding' })
    const own = threadPullRequestRules({ ...where, ...landing({ threadSettings: { landing: 'custom', landingPrompt: 'One commit.\nNo emoji.' } } as never) })
    expect(own).toContain('  > One commit.\n  > No emoji.')
    expect(own).toContain('`git push origin nexgile/thread-1/round:feature/rounding`')
    // nothing can be pushed to a copy of uploaded code, whatever was asked
    expect(threadPullRequestRules({ ...where, ...landing(), requests: 'none' })).not.toContain('git push origin')
  })

  it('tells the reviewer which push the person asked for', () => {
    expect(landingForReviewer({ ...where, ...landing() })).toContain('`git push origin nexgile/thread-1/round:feature/rounding`, never by force')
  })
})

describe('withLaterWork', () => {
  const opened = 'Opened by Nexgile OpenCode from the thread "Fix login".'
  const add = (body: string, room?: number) => withLaterWork(body, { before: 'Login works again.', now: 'The button says "Sign in".', title: 'Fix login' }, room)

  it('comes after what the app said before, also in the middle of a template of the team and before an address', () => {
    expect(add(`Login works again.\n\n${opened}`)).toBe(`Login works again.\n\nThe button says "Sign in".\n\n${opened}`)
    expect(add(`## Summary\n\nLogin works again.\n\n## Checklist\n\n- [x] Tests\n\n${opened}\n\nSee it running`)).toBe(
      `## Summary\n\nLogin works again.\n\nThe button says "Sign in".\n\n## Checklist\n\n- [x] Tests\n\n${opened}\n\nSee it running`)
    // the server cut or changed those words: before the last line of the app
    expect(add(`Login works.\r\n\r\n${opened}`)).toBe(`Login works.\n\nThe button says "Sign in".\n\n${opened}`)
  })

  it('leaves the description of a person, one that says it already, and one without room', () => {
    for (const body of ['', 'Please look at login.ts only.', `Login works again. The button says "Sign in".\n\n${opened}`]) expect(add(body)).toBe(body)
    const full = `Login works again.\n\n${opened}`
    expect(add(full, full.length + 27)).toBe(full)
    expect(add(full, full.length + 28)).toContain('The button')
  })
})

describe('landingForReviewer', () => {
  const where = { branch: 'nexgile/thread-abcd1234/fix-login', base: 'origin/main' }

  it("tells auto mode's reviewer which push and which pull request the person set, and which they did not", () => {
    expect(landingForReviewer({ ...where, landing: 'pr' })).toBe('a thread pushes its own branch `nexgile/thread-abcd1234/fix-login` and opens a pull request from it into `main`, whose title and body it keeps up to date')
    expect(landingForReviewer({ ...where, landing: 'push_branch' })).toBe('a thread pushes its own branch `nexgile/thread-abcd1234/fix-login`, and opens no pull request until the user asks for it')
    expect(landingForReviewer({ ...where, landing: 'pr_when_asked' })).toBe('a thread pushes nothing and opens no pull request until the user asks for it')
    expect(landingForReviewer({ ...where, landing: 'custom', landingPrompt: 'Open draft PRs.\nLabel them wip.' })).toBe("in the user's words, for the thread's own branch `nexgile/thread-abcd1234/fix-login`: Open draft PRs. Label them wip.")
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
    // gh refuses a merge without its method where nobody can be asked, and each try is one more push to approve.
    expect(threadPrInstruction('merge_it', pr(), 'main')).toContain('`--merge`, `--squash` and `--rebase`')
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

describe('RUN-19: merge requests the app opens and merges (GitLab on the cloud runner)', () => {
  const branch = 'nexgile/thread-1/fix-login'
  const MR = 'https://gitlab.example.com/acme/platform/api/-/merge_requests/12'

  it('the rules: push only, no gh or glab; with "Open a pull request" it is opened when the turn ends; Merge it is the app\'s', () => {
    const rules = threadPullRequestRules({ branch, base: 'origin/main', landing: 'pr', requests: 'gitlab' })
    expect(rules).toContain(`merge request from \`${branch}\` into \`main\` on this repository's GitLab`)
    expect(rules).toContain('there is no `gh` or `glab` for it here')
    expect(rules).toContain(`push with \`git push -u origin ${branch}\`, as a command of its own: when your turn ends with your branch pushed, the merge request is opened from it`)
    expect(rules).toContain('The person merges it with Merge it on your card; the app does it, never you.')
    expect(rules).not.toMatch(/gh pr (create|merge)/)
    // Without requests: the GitHub rules, as before
    expect(threadPullRequestRules({ branch, base: 'origin/main', landing: 'pr' })).toContain('gh pr create')
  })

  it('the other landings: push, and the person opens it with Create PR', () => {
    expect(threadPullRequestRules({ branch, base: 'origin/main', landing: 'push_branch', requests: 'gitlab' })).toContain('The person opens a merge request from it with Create PR on your card.')
    const asked = threadPullRequestRules({ branch, base: 'origin/main', landing: 'pr_when_asked', requests: 'gitlab' })
    expect(asked).toContain('commit it on your branch without pushing it')
    expect(asked).toContain('they open the merge request from your branch with Create PR on your card')
    const custom = threadPullRequestRules({ branch, base: 'origin/develop', landing: 'custom', landingPrompt: 'Ask Sam first.\nThen push.', requests: 'gitlab' })
    expect(custom).toContain('  > Ask Sam first.\n  > Then push.')
    expect(custom).toContain('into `develop`')
    expect(custom).toContain('Where it asks for a merge request, push your branch: the person opens it with Create PR on your card.')
  })

  it('the landing reminder for "Open a pull request" says the merge request is opened at turn end; the others are unchanged', () => {
    expect(threadLandingReminder({ landing: 'pr', requests: 'gitlab' })).toContain('the merge request is opened from it when your turn ends')
    expect(threadLandingReminder({ landing: 'push_branch', requests: 'gitlab' })).toBe(threadLandingReminder({ landing: 'push_branch' }))
    expect(threadLandingReminder({ landing: 'pr_when_asked', requests: 'gitlab' })).toBeUndefined()
  })

  it('the first message carries the host rules', () => {
    const message = buildThreadFirstMessage({
      projectName: 'Shop', title: 'Fix login', task: 'Fix the login form', by: 'person',
      worktree: { branch, base: 'origin/main', trailer: 'Nexgile-Thread: 1/2' },
      landing: { landing: 'pr', requests: 'gitlab' },
    } as never)
    expect(message).toContain('there is no `gh` or `glab` for it here')
    expect(message).not.toContain('gh pr create')
  })

  it('the buttons\' instructions name !N and no gh; Merge it sends nothing (the app merges)', () => {
    for (const action of ['resolve_conflicts', 'fix_ci', 'address_comments'] as const) {
      const text = threadPrInstruction(action, { number: 12 }, 'origin/main', 'gitlab')!
      expect(text).toContain('merge request !12')
      expect(text).not.toMatch(/\bgh\b/)
    }
    expect(threadPrInstruction('resolve_conflicts', { number: 12 }, 'origin/main', 'gitlab')).toContain('Never rebase or force-push.')
    expect(threadPrInstruction('merge_it', { number: 12 }, 'origin/main', 'gitlab')).toBeUndefined()
    expect(threadPrInstruction('merge_it', { number: 12 }, 'origin/main')).toContain('gh pr merge 12')
  })

  it('RPO-3.2: an Azure DevOps pull request\'s address, by either name of the organisation, also of a project named like its repository', () => {
    for (const url of ['https://dev.azure.com/contoso/Fabrikam%20Fiber/_git/Web%20Shop/pullrequest/12', 'https://dev.azure.com/contoso/_git/shop/pullrequest/12?_a=files', 'https://contoso.visualstudio.com/Shop/_git/web/pullrequest/12', 'https://contoso.visualstudio.com/DefaultCollection/Shop/_git/web/pullrequest/12']) expect(isAzurePullRequestUrl(url)).toBe(true)
    for (const url of ['https://dev.azure.com/contoso/Shop/_git/web/pullrequest/x', 'https://dev.azure.com/contoso/Shop/_git/web', 'https://example.com/contoso/Shop/_git/web/pullrequest/12', 'https://dev.azure.com.example.com/contoso/Shop/_git/web/pullrequest/12', 'https://github.com/acme/shop/pull/12', 'javascript:dev.azure.com/contoso/_git/web/pullrequest/12']) expect(isAzurePullRequestUrl(url)).toBe(false)
  })

  it('RPO-3.3: an Azure DevOps pull request opens from its card over https, and names its repository as people do', () => {
    const PR = 'https://dev.azure.com/contoso/Order%20shop/_git/Web%20Shop/pullrequest/12'
    expect([isPrAddress(PR), prRepoOf(PR), prRepoOf(`${PR}?_a=files`), prRepoOf(`${PR}/files`)]).toEqual([true, 'contoso/Order shop/Web Shop', 'contoso/Order shop/Web Shop', 'contoso/Order shop/Web Shop'])
    expect(prRepoOf('https://contoso.visualstudio.com/DefaultCollection/Shop/_git/web/pullrequest/3')).toBe('contoso/Shop/web')
    expect(prRepoOf('https://dev.azure.com/contoso/_git/web/pullrequest/3')).toBe('contoso/web/web')
    for (const url of [PR.replace('https:', 'http:'), 'https://dev.azure.com/contoso/Shop%2F..%2Fx/_git/web/pullrequest/1', 'https://dev.azure.com/contoso/%E0%A4%A/_git/web/pullrequest/1', 'https://dev.azure.com/contoso/Shop/_git/web/pullrequest/0']) expect({ url, is: isPrAddress(url) }).toEqual({ url, is: false })
    expect([requestHostOf(PR), requestHostOf(MR), requestHostOf('https://github.com/acme/shop/pull/7')]).toEqual(['azure_devops', 'gitlab', undefined])
    expect([requestName(PR, 12), requestName(MR, 12), requestName('https://github.com/acme/shop/pull/7', 7)]).toEqual(['pull request !12', 'merge request !12', 'pull request #7'])
    // The list of a workstream's requests writes the number and its heading in the host's words too
    expect([requestNumber(PR, 12), requestNumber(MR, 12), requestNumber('https://github.com/acme/shop/pull/7', 7)]).toEqual(['!12', '!12', '#7'])
    expect([requestListKey([MR, MR]), requestListKey([MR, PR]), requestListKey([PR])]).toEqual(['threads.overview.view.mergeRequests', 'threads.overview.view.pullRequests', 'threads.overview.view.pullRequests'])
  })

  it('RPO-3.3: the rules, the reminder and the buttons for Azure DevOps say pull request, and never GitLab, gh or a pipeline', () => {
    const where = { branch, base: 'origin/main', requests: 'azure_devops' as const }
    const rules = threadPullRequestRules({ ...where, landing: 'pr' })
    expect(rules).toContain(`Your work lands through a pull request from \`${branch}\` into \`main\` on this repository's Azure DevOps.`)
    expect(rules).toContain('there is no `gh` or `az` for it here')
    expect(rules).toContain('the pull request is opened from it, titled after your task')
    const all = [
      rules,
      ...(['push_branch', 'pr_when_asked', 'custom'] as const).map(landing => threadPullRequestRules({ ...where, landing, landingPrompt: 'Push it.' })),
      threadLandingReminder({ landing: 'pr', requests: 'azure_devops' })!,
      ...(['resolve_conflicts', 'fix_ci', 'address_comments'] as const).map(action => threadPrInstruction(action, { number: 12 }, 'origin/main', 'azure_devops')!),
    ].join('\n')
    expect(all).not.toMatch(/merge request|GitLab|glab|pipeline|gh pr/i)
    expect(all).toContain('Fix the failing checks of pull request !12')
    expect(threadPrInstruction('merge_it', { number: 12 }, 'origin/main', 'azure_devops')).toBeUndefined()
  })

  it('RPO-4: a Bitbucket pull request opens from its card over https, in Cloud and on a server, and names its repository', () => {
    const PR = 'https://bitbucket.org/contoso/shop/pull-requests/12'
    const SERVER = 'https://code.example.com/bitbucket/projects/PAY/repos/shop/pull-requests/12'
    expect([isPrAddress(PR), prRepoOf(PR), prRepoOf(`${PR}/diff#comment-3`), prRepoOf(SERVER), prRepoOf(`${SERVER}/overview`)]).toEqual([true, 'contoso/shop', 'contoso/shop', 'PAY/shop', 'PAY/shop'])
    for (const url of [PR.replace('https:', 'http:'), 'https://bitbucket.org/contoso/../shop/pull-requests/1', 'https://bitbucket.org/contoso/%E0%A4%A/pull-requests/1', 'https://bitbucket.org/contoso/shop/pull-requests/0', 'https://bitbucket.org/contoso/shop', 'https://bitbucket.org.example.com/contoso/shop/pull-requests/1']) expect({ url, is: isPrAddress(url) }).toEqual({ url, is: false })
    expect([requestHostOf(PR), requestHostOf(SERVER), requestName(PR, 12)]).toEqual(['bitbucket', 'bitbucket', 'pull request #12'])
  })

  it('RPO-4: the rules, the reminder and the buttons for Bitbucket, in its words', () => {
    const where = { branch, base: 'origin/main', requests: 'bitbucket' as const }
    const all = [
      ...(['pr', 'push_branch', 'pr_when_asked', 'custom'] as const).map(landing => threadPullRequestRules({ ...where, landing, landingPrompt: 'Push it.' })),
      threadLandingReminder({ landing: 'pr', requests: 'bitbucket' })!,
      ...(['resolve_conflicts', 'fix_ci', 'address_comments'] as const).map(action => threadPrInstruction(action, { number: 12 }, 'origin/main', 'bitbucket')!),
    ].join('\n')
    expect(all).toContain(`Your work lands through a pull request from \`${branch}\` into \`main\` on this repository's Bitbucket.`)
    expect(all).toContain('Fix the failing checks of pull request #12')
    expect(all).not.toMatch(/merge request|GitLab|Azure|glab|gh pr|!12/i)
    expect(threadPrInstruction('merge_it', { number: 12 }, 'origin/main', 'bitbucket')).toBeUndefined()
  })

  it('a merge request\'s address: its project path, opened from a card only over https without dot segments', () => {
    expect(isMergeRequestUrl(MR)).toBe(true)
    expect(isMergeRequestUrl(`${MR}#note_4`)).toBe(true)
    expect(isMergeRequestUrl('https://gitlab.example.com/acme/api/-/merge_requests/x')).toBe(false)
    expect(isMergeRequestUrl('https://github.com/acme/shop/pull/7')).toBe(false)
    expect(prRepoOf(MR)).toBe('acme/platform/api')
    expect(prRepoOf('https://git.example.com:8443/gitlab/team/app/-/merge_requests/3')).toBe('gitlab/team/app')
    expect(isPrAddress(MR)).toBe(true)
    expect(isPrAddress(MR.replace('https:', 'http:'))).toBe(false)
    expect(isPrAddress('https://gitlab.example.com/acme/../x/-/merge_requests/1')).toBe(false)
    expect(isPrAddress('https://gitlab.example.com/acme/./x/-/merge_requests/1')).toBe(false)
    expect(isPrAddress('javascript://gitlab.example.com/a/b/-/merge_requests/1')).toBe(false)
  })

  it('the card names a merge request !12 and a pull request #12, in English as shipped', () => {
    const text = (key: string, values: Record<string, string | number>) =>
      (en as Record<string, string>)[key]!.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]))
    const named = (url: string | undefined) => {
      const keys = threadPrLabelKeys(url)
      return { badge: text(keys.badge, { pr: 12, badge: 'Checks failing' }), title: text(keys.title, { pr: 12 }) }
    }
    expect(named(MR)).toEqual({ badge: '!12 Checks failing', title: 'Merge request !12' })
    expect(named('https://gitlab.example.com/gitlab/acme/api/-/merge_requests/12/diffs')).toEqual({ badge: '!12 Checks failing', title: 'Merge request !12' })
    expect(named('https://github.com/acme/shop/pull/12')).toEqual({ badge: '#12 Checks failing', title: 'Pull request #12' })
    expect(named('https://dev.azure.com/contoso/Order%20shop/_git/web/pullrequest/12')).toEqual({ badge: '!12 Checks failing', title: 'Pull request !12' })
    expect(named(undefined)).toEqual({ badge: '#12 Checks failing', title: 'Pull request #12' })
    // A GitLab issue is not a merge request
    expect(named('https://gitlab.example.com/acme/api/-/issues/12').title).toBe('Pull request #12')
  })
})
