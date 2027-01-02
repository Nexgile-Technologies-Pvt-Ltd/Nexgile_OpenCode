/** THR-16: a thread merges one pull request, with `gh pr merge`, after the person's **Merge it**, and nothing else on any code host. */
import { describe, expect, it } from 'bun:test'
import { THREAD_MERGE_GRANT_MS } from '../../../threads/pr-watch.ts'
import { threadMergeRefusal, threadToolMergeRefusal } from '../thread-merge.ts'

describe('Merge it allows one merge, for an hour', () => {
  const now = Date.parse('2026-11-10T12:00:00.000Z')
  const grant = { pr: 7, repo: 'acme/shop', until: now + THREAD_MERGE_GRANT_MS }
  it('refuses gh pr merge without the person\'s click, or after the hour', () => {
    expect(threadMergeRefusal('gh pr merge 7 --squash', undefined, now)).toContain('never merges a pull request on its own')
    expect(threadMergeRefusal('gh pr merge 7', { pr: 7, until: now - 1 }, now)).toBeDefined()
    expect(threadMergeRefusal('cd /w && GH_HOST=github.com gh pr merge', undefined, now)).toBeDefined()
  })
  it.each(['bash -c "gh pr merge 7"', 'gh -R acme/shop pr merge 7', 'gh pr --repo acme/shop merge 7', 'env GH_DEBUG=1 gh pr merge 7', 'echo $(gh pr merge 7)', 'if true; then gh pr merge 7; fi', 'gh.exe pr merge 7', '/usr/bin/gh pr merge 7'])(
    'however it is written: %s', (command) => {
      expect(threadMergeRefusal(command, undefined, now)).toContain('on its own')
      expect(threadMergeRefusal(command, grant, now)).toBeUndefined()
      expect(threadMergeRefusal(command, { ...grant, pr: 8 }, now)).toContain('#8 only, not #7')
    })
  it('allows that pull request\'s merge only, never with --admin, never through gh api', () => {
    expect(threadMergeRefusal('gh pr merge 7 --squash', grant, now)).toBeUndefined()
    expect(threadMergeRefusal('gh pr merge https://github.com/acme/shop/pull/7 --merge', grant, now)).toBeUndefined()
    expect(threadMergeRefusal('gh pr merge --squash --subject 8 7', grant, now)).toBeUndefined()
    expect(threadMergeRefusal('gh pr merge --merge', grant, now)).toBeUndefined()
    expect(threadMergeRefusal('gh pr merge 8', grant, now)).toContain('#7 only, not #8')
    expect(threadMergeRefusal('gh pr merge 7 --squash && gh pr merge 8 --squash', grant, now)).toContain('#7 only, not #8')
    expect(threadMergeRefusal('gh pr merge 7 --admin', grant, now)).toContain('--admin')
    expect(threadMergeRefusal('gh api -X PUT repos/acme/shop/pulls/7/merge', grant, now)).toContain('gh api')
    expect(threadMergeRefusal("gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'", grant, now)).toContain('gh api')
  })
  it.each(['gh pr merge 7 -R acme/other', 'gh pr merge 7 --repo=acme/other', 'gh pr merge https://github.com/acme/other/pull/7', 'GH_REPO=acme/other gh pr merge 7'])(
    'and not the one of another repository with the same number: %s', (command) => {
      expect(threadMergeRefusal(command, grant, now)).toContain('#7 of acme/shop only, not one of acme/other')
      // what was clicked before the repository was kept with it
      expect(threadMergeRefusal(command, { pr: 7, until: grant.until }, now)).toBeUndefined()
    })
  it('takes its repository however it is named', () => {
    for (const repo of ['acme/shop', 'Acme/Shop', 'github.com/acme/shop', 'https://github.com/acme/shop.git']) expect(threadMergeRefusal(`gh pr merge 7 -R ${repo}`, grant, now)).toBeUndefined()
  })
  it.each([
    'glab mr merge 7', 'glab mr accept 7', 'glab mr note 7 -m "/merge"', 'glab api -X PUT projects/7/merge_requests/7/merge', 'glab api -X POST projects/7/merge_trains/merge_requests/7',
    'az repos pr update --id 7 --status completed', 'az repos pr update --id 7 --auto-complete true',
    'curl -X POST https://api.bitbucket.org/2.0/repositories/acme/shop/pullrequests/7/merge', 'curl -X PUT https://api.github.com/repos/acme/shop/pulls/7/merge',
    'git push -o merge_request.auto_merge origin thread/one',
  ])('no click allows another way, on any host: %s', (command) => {
    for (const given of [undefined, grant]) expect(threadMergeRefusal(command, given, now)).toContain('never merges a pull request or a merge request this way')
  })
  it('nor a tool of a connected source', () => {
    expect(threadToolMergeRefusal('merge_pull_request', { pullNumber: 7 })).toContain('this way')
    expect(threadToolMergeRefusal('update_pull_request', { id: 7, status: 'completed' })).toContain('this way')
    expect(threadToolMergeRefusal('api_gitlab', { method: 'PUT', path: '/projects/7/merge_requests/7/merge' })).toContain('this way')
    expect(threadToolMergeRefusal('create_pull_request', { title: 'merge' })).toBeUndefined()
    expect(threadToolMergeRefusal('search', { query: 'merge pull request' })).toBeUndefined()
  })
  it('leaves other commands alone, a push too: which branch a thread may push to is asked elsewhere', () => {
    for (const command of ['gh pr view 7 --json state', 'git merge origin/main', 'echo "gh pr merge is not run here"', 'git push origin main', 'git commit -m "gh pr merge 7"', 'glab mr view 7', 'npm run merge']) {
      expect([command, threadMergeRefusal(command, undefined, now)]).toEqual([command, undefined])
    }
  })
})
