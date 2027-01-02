/**
 * PLT-15 step 5: what a heartbeat's watches become (`watchesOf`) and which pull requests a GitHub event names
 * (`pullRequestNumbersOf`). Storing them and the wakes are in test/runner-control.integration.ts.
 */
import { describe, expect, it } from 'bun:test'
import { MAX_EVENT_PULL_REQUESTS, pullRequestNumbersOf, watchesOf, watchRepo } from './watches.ts'

describe('watchRepo', () => {
  it('lower-cases owner/name and refuses anything else', () => {
    expect(watchRepo('Acme-Dev/Hello-World')).toBe('acme-dev/hello-world')
    expect(watchRepo(' acme/x.y_z ')).toBe('acme/x.y_z')
    for (const bad of ['acme', 'acme/', '/x', 'a b/c', 'a/..', './b', 'acme/hello world', 'a/b#7', `${'a'.repeat(101)}/b`, '', 7, null]) expect(watchRepo(bad)).toBeNull()
    // RPO-3.3: organisation, project and repository of Azure DevOps have spaces and any letters
    expect(watchRepo('Contoso/Rückgaben & Zahlung/Order service')).toBe('contoso/rückgaben & zahlung/order service')
    for (const bad of ['contoso/My shop', 'contoso/../My web', 'contoso/My shop/a\\b', 'contoso/My shop/a\nb', 'contoso/My shop/web/x y']) expect(watchRepo(bad)).toBeNull()
  })

  it("keeps a GitLab project's group/sub-group/project path (RUN-19), up to 20 segments and 200 characters", () => {
    expect(watchRepo('Acme/Platform/Specs')).toBe('acme/platform/specs')
    expect(watchRepo(Array.from({ length: 20 }, (_, i) => `g${i}`).join('/'))).not.toBeNull()
    for (const bad of [Array.from({ length: 21 }, (_, i) => `g${i}`).join('/'), Array.from({ length: 10 }, () => 'a'.repeat(20)).join('/'), 'acme//specs', 'acme/sub/', 'acme/sub/..']) expect(watchRepo(bad)).toBeNull()
  })
})

describe('watchesOf', () => {
  const hb = (watchedPullRequests: Array<{ repo: string; number: number }>, githubTriggers: Array<{ repo: string; event: string }> = []) => ({ watchedPullRequests, githubTriggers })

  it('keeps valid watches once, in lower case', () => {
    const { watches, dropped } = watchesOf(
      hb(
        [
          { repo: 'Acme-Dev/Hello-World', number: 7 },
          { repo: 'acme-dev/hello-world', number: 7 },
          { repo: 'acme-dev/hello-world', number: 8 },
        ],
        [
          { repo: 'acme-dev/hello-world', event: 'push' },
          { repo: 'acme-dev/hello-world', event: 'pull_request.opened' },
          { repo: 'ACME-dev/hello-world', event: 'push' },
        ],
      ),
      ['acme-dev/Hello-World'],
    )
    expect(watches).toEqual([
      { kind: 'pull_request', repo: 'acme-dev/hello-world', number: 7 },
      { kind: 'pull_request', repo: 'acme-dev/hello-world', number: 8 },
      { kind: 'github_trigger', repo: 'acme-dev/hello-world', event: 'push' },
      { kind: 'github_trigger', repo: 'acme-dev/hello-world', event: 'pull_request.opened' },
    ])
    expect(dropped).toBe(0)
  })

  it('keeps the branches of threads that a project names otherwise (#2305), as they are written', () => {
    const own = (branch: string, repo = 'Acme-Dev/Hello-World') => ({ repo, branch })
    const { watches, dropped } = watchesOf({ ...hb([]), ownBranches: [own('feature/ABC-1-x'), own('feature/ABC-1-x'), own('push'), own('a b'), own('-x'), own('feature/y', 'other/repo')] }, ['acme-dev/hello-world'])
    expect(watches).toEqual([{ kind: 'own_branch', repo: 'acme-dev/hello-world', event: 'feature/ABC-1-x' }, { kind: 'own_branch', repo: 'acme-dev/hello-world', event: 'push' }])
    expect(dropped).toBe(3)
  })

  it('drops bad numbers, bad event names and repositories the workspace does not have', () => {
    const { watches, dropped } = watchesOf(
      hb(
        [
          { repo: 'acme-dev/hello-world', number: 0 },
          { repo: 'acme-dev/hello-world', number: -3 },
          { repo: 'acme-dev/hello-world', number: 2 ** 31 },
          { repo: 'other/repo', number: 1 },
          { repo: 'not a repo', number: 1 },
        ],
        [
          { repo: 'acme-dev/hello-world', event: 'Push' },
          { repo: 'acme-dev/hello-world', event: 'push.opened.again' },
          { repo: 'acme-dev/hello-world', event: 'check-run' },
          { repo: 'acme-dev/hello-world', event: '' },
          { repo: 'other/repo', event: 'push' },
        ],
      ),
      ['acme-dev/hello-world'],
    )
    expect(watches).toEqual([])
    expect(dropped).toBe(10)
    // Without a repository list every valid repository is kept.
    expect(watchesOf(hb([{ repo: 'other/repo', number: 1 }]), null).watches).toEqual([{ kind: 'pull_request', repo: 'other/repo', number: 1 }])
  })
})

describe('pullRequestNumbersOf', () => {
  it('reads the pull request of pull_request events, of a comment on a pull request and of checks and workflow runs', () => {
    expect(pullRequestNumbersOf('pull_request', { number: 7, pull_request: { number: 7 } })).toEqual([7])
    expect(pullRequestNumbersOf('pull_request_review', { pull_request: { number: 7 } })).toEqual([7])
    expect(pullRequestNumbersOf('pull_request_review_comment', { pull_request: { number: 9 } })).toEqual([9])
    expect(pullRequestNumbersOf('issue_comment', { issue: { number: 12, pull_request: { url: 'x' } } })).toEqual([12])
    expect(pullRequestNumbersOf('check_run', { check_run: { pull_requests: [{ number: 3 }, { number: 4 }] } })).toEqual([3, 4])
    expect(pullRequestNumbersOf('check_suite', { check_suite: { pull_requests: [{ number: 5 }] } })).toEqual([5])
    expect(pullRequestNumbersOf('workflow_run', { workflow_run: { pull_requests: [{ number: 6 }] } })).toEqual([6])
  })

  it('names none for an issue, a push or a malformed payload', () => {
    expect(pullRequestNumbersOf('issue_comment', { issue: { number: 12 } })).toEqual([])
    expect(pullRequestNumbersOf('issues', { issue: { number: 12 } })).toEqual([])
    expect(pullRequestNumbersOf('push', { number: 7 })).toEqual([])
    expect(pullRequestNumbersOf('pull_request', null)).toEqual([])
    expect(pullRequestNumbersOf('pull_request', [7])).toEqual([])
    expect(pullRequestNumbersOf('pull_request', { pull_request: { number: '7' } })).toEqual([])
    expect(pullRequestNumbersOf('pull_request', { pull_request: { number: 1.5 } })).toEqual([])
    expect(pullRequestNumbersOf('check_run', { check_run: { pull_requests: 'x' } })).toEqual([])
  })

  it("reads the iid of PLT-06's GitLab Merge Request Hook (RUN-19), not its global id", () => {
    expect(pullRequestNumbersOf('Merge Request Hook', { object_kind: 'merge_request', object_attributes: { id: 90_001, iid: 12, action: 'update' } })).toEqual([12])
    expect(pullRequestNumbersOf('Merge Request Hook', { object_attributes: { iid: '12' } })).toEqual([])
    expect(pullRequestNumbersOf('Merge Request Hook', { iid: 12 })).toEqual([])
    expect(pullRequestNumbersOf('Push Hook', { object_attributes: { iid: 12 } })).toEqual([])
  })

  it('reads at most 50 numbers', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({ number: i + 1 }))
    expect(pullRequestNumbersOf('check_suite', { check_suite: { pull_requests: many } })).toHaveLength(MAX_EVENT_PULL_REQUESTS)
  })
})
