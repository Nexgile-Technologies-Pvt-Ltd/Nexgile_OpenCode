import { describe, expect, test } from 'bun:test'
import { renamedRequestUrl, threadAfterRename, withRenamedPage, type RenamedRepository } from '../renamed-repository.ts'
import type { ThreadPr, ThreadRecord } from '../types.ts'

const renamed = (host: string, was: string, fullName: string, cloneUrl: string): RenamedRepository => ({ was: { fullName: was, host }, now: { fullName, cloneUrl } })
const gitHub = renamed('github.com', 'octo/old', 'octo-shop/new', 'https://github.com/octo-shop/new.git')

describe('the address of a request after its repository got another name', () => {
  test.each([
    ['GitHub', gitHub, 'https://github.com/octo/old/pull/12', 'https://github.com/octo-shop/new/pull/12'],
    ['GitHub, written in other letters, with a part of its page', gitHub, 'https://github.com/Octo/Old/pull/12/files#diff-1', 'https://github.com/octo-shop/new/pull/12/files#diff-1'],
    ['GitLab', renamed('gitlab.com', 'group/sub/old', 'group/new', 'https://gitlab.com/group/new.git'), 'https://gitlab.com/group/sub/old/-/merge_requests/3', 'https://gitlab.com/group/new/-/merge_requests/3'],
    ['GitLab below a path', renamed('git.corp.test', 'group/old', 'group/new', 'https://git.corp.test/gitlab/group/new.git'), 'https://git.corp.test/gitlab/group/old/-/merge_requests/3', 'https://git.corp.test/gitlab/group/new/-/merge_requests/3'],
    ['Bitbucket', renamed('bitbucket.org', 'space/old', 'space/new', 'https://bitbucket.org/space/new.git'), 'https://bitbucket.org/space/old/pull-requests/8', 'https://bitbucket.org/space/new/pull-requests/8'],
    ['a Bitbucket server', renamed('bb.corp.test', 'SHOP/old', 'WEB/new', 'https://bb.corp.test/git/scm/web/new.git'), 'https://bb.corp.test/git/projects/SHOP/repos/old/pull-requests/8', 'https://bb.corp.test/git/projects/WEB/repos/new/pull-requests/8'],
    ['a person\'s own on a Bitbucket server', renamed('bb.corp.test', '~ada/old', '~ada/new', 'https://bb.corp.test/scm/~ada/new.git'), 'https://bb.corp.test/users/ada/repos/old/pull-requests/8', 'https://bb.corp.test/users/ada/repos/new/pull-requests/8'],
    ['Azure DevOps', renamed('dev.azure.com', 'contoso/Order shop/old', 'contoso/Order shop/new one', 'https://dev.azure.com/contoso/Order%20shop/_git/new%20one'), 'https://dev.azure.com/contoso/Order%20shop/_git/old/pullrequest/4', 'https://dev.azure.com/contoso/Order%20shop/_git/new%20one/pullrequest/4'],
    ['Azure DevOps at its older address', renamed('dev.azure.com', 'contoso/web/web', 'contoso/web/new', 'https://dev.azure.com/contoso/web/_git/new'), 'https://contoso.visualstudio.com/_git/web/pullrequest/4', 'https://dev.azure.com/contoso/web/_git/new/pullrequest/4'],
  ])('%s', (_host, change, url, now) => {
    expect(renamedRequestUrl(url, change)).toBe(now)
  })

  test.each([
    'https://github.com/octo/older/pull/12',
    'https://github.corp.test/octo/old/pull/12',
    'https://github.com/octo/old',
    'https://github.com/octo/old/issues/12',
    'not an address',
  ])('%s is not one of them', (url) => {
    expect(renamedRequestUrl(url, gitHub)).toBeNull()
  })
})

test('an address in a text follows when it is below the page of the repository', () => {
  expect(withRenamedPage('check:abc:CI / test:https://github.com/Octo/old/actions/runs/7/job/9', gitHub)).toBe('check:abc:CI / test:https://github.com/octo-shop/new/actions/runs/7/job/9')
  expect(withRenamedPage('check:abc:CI / test:https://ci.corp.test/octo/old/7', gitHub)).toBe('check:abc:CI / test:https://ci.corp.test/octo/old/7')
  expect(withRenamedPage('check:abc:CI / test:https://github.com/octo/older/actions/runs/7', gitHub)).toBe('check:abc:CI / test:https://github.com/octo/older/actions/runs/7')
  expect(withRenamedPage('https://dev.azure.com/contoso/web/_build/7', renamed('dev.azure.com', 'contoso/web/old', 'contoso/web/new', 'https://dev.azure.com/contoso/web/_git/new'))).toBe('https://dev.azure.com/contoso/web/_build/7')
})

describe('a thread after a repository of its work got another name', () => {
  const pr = (repo: string, number: number): ThreadPr => ({ number, url: `https://github.com/${repo}/pull/${number}`, repo, state: 'open', checks: 'failing', review: 'none', at: '2027-01-02T10:00:00.000Z', mergeWhenReady: true })
  const thread = (over: Partial<ThreadRecord>): ThreadRecord => ({ id: 'th_1', title: 'Late', ...over }) as ThreadRecord

  test('its own pull request, those of its other repositories and what it wrote about them follow; their switches stay', () => {
    const before = thread({
      pr: pr('octo/old', 12),
      repos: [{ pr: pr('octo/other', 3) }, { pr: pr('octo/old', 13) }, {}] as ThreadRecord['repos'],
      described: [{ url: 'https://github.com/octo/old/pull/12', commit: 'abc', said: 'Done.' }],
    })
    const after = threadAfterRename(before, gitHub)!
    expect(after.pr).toEqual({ ...pr('octo-shop/new', 12) })
    expect(after.repos?.map(r => r.pr?.url)).toEqual(['https://github.com/octo/other/pull/3', 'https://github.com/octo-shop/new/pull/13', undefined])
    expect(after.described?.[0]?.url).toBe('https://github.com/octo-shop/new/pull/12')
    expect(before.pr?.repo).toBe('octo/old')
  })

  test('nothing to do for a thread without one there', () => {
    expect(threadAfterRename(thread({}), gitHub)).toBeNull()
    expect(threadAfterRename(thread({ pr: pr('octo/other', 3) }), gitHub)).toBeNull()
  })
})
