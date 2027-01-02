/** RPO-9 (#983): which requests to a Git server go through a relay, and what becomes of one that tries to lead elsewhere. Pure. */
import { describe, expect, test } from 'bun:test'
import type { RelayGitKind } from '@nexgile/platform-client/schemas/relay'
import { bodyStays, clonePathOf, readGitRequest, ruleOf } from '../git-requests.ts'

const read = (kind: RelayGitKind, method: string, path: string) => {
  const r = readGitRequest(kind, method, path)
  return r && (r.about === 'own' ? { own: r.question, path: r.path } : { repository: r.repository, id: r.projectId, git: r.git, writes: r.writes, path: r.path(r.repository) })
}
const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))

describe('RPO-9: Git through a relay', () => {
  test('the three requests of Git, and whether they write', () => {
    expect(read('gitlab', 'GET', '/plant/line/control.git/info/refs?service=git-upload-pack')).toEqual({ repository: 'plant/line/control', id: null, git: 'git-upload-pack', writes: false, path: '/plant/line/control.git/info/refs?service=git-upload-pack' })
    expect(read('gitlab', 'POST', '/plant/control.git/git-upload-pack')).toMatchObject({ git: 'git-upload-pack', writes: false })
    expect(read('gitlab', 'POST', '/plant/control.git/git-receive-pack')).toMatchObject({ git: 'git-receive-pack', writes: true })
    expect(read('gitlab', 'GET', '/plant/control.git/info/refs?service=git-receive-pack')).toMatchObject({ writes: true })
    expect(read('bitbucket', 'POST', '/scm/plant/control.git/git-receive-pack')).toMatchObject({ repository: 'plant/control', writes: true })
    expect(read('generic', 'GET', '/srv/git/old%20tools.git/info/refs?service=git-upload-pack')).toMatchObject({ repository: 'srv/git/old tools.git', path: '/srv/git/old%20tools.git/info/refs?service=git-upload-pack' })
  })

  test('a name without .git gets it, because these servers answer with a redirect, which is not followed', () => {
    expect(read('gitlab', 'GET', '/plant/control/info/refs?service=git-upload-pack')).toMatchObject({ repository: 'plant/control', path: '/plant/control.git/info/refs?service=git-upload-pack' })
    expect(clonePathOf('bitbucket', '~max/Tools')).toBe('/scm/~max/Tools.git')
  })

  test('nothing beside them: other methods, other services, large files, old Git', () => {
    for (const [method, path] of [
      ['POST', '/plant/control.git/info/refs?service=git-upload-pack'],
      ['GET', '/plant/control.git/git-upload-pack'],
      ['GET', '/plant/control.git/info/refs'],
      ['GET', '/plant/control.git/info/refs?service=git-upload-archive'],
      ['GET', '/plant/control.git/info/refs?service=git-upload-pack&private_token=x'],
      ['GET', '/plant/control.git/HEAD'],
      ['GET', '/plant/control.git/objects/info/packs'],
      ['POST', '/plant/control.git/info/lfs/objects/batch'],
      ['DELETE', '/plant/control.git/git-receive-pack'],
      ['GET', '/admin/users'],
      ['GET', '/'],
      ['GET', ''],
    ] as const)
      for (const kind of ['gitlab', 'bitbucket', 'generic'] as const) expect([kind, method, path, read(kind, method, path)]).toEqual([kind, method, path, null])
  })

  test('a path that leads out of the repository is none', () => {
    for (const path of ['/plant/../secret/control.git/git-upload-pack', '/plant/%2e%2e/control.git/git-upload-pack', '/plant//control.git/git-upload-pack', '/plant/a%2Fb/control.git/git-upload-pack', '/plant/a%5Cb.git/git-upload-pack', '/plant/a%00.git/git-upload-pack', '/plant/%zz.git/git-upload-pack', '/plant/control.git#/git-upload-pack', '/plant/con trol.git/git-upload-pack'])
      for (const kind of ['gitlab', 'bitbucket', 'generic'] as const) expect([path, read(kind, 'POST', path)]).toEqual([path, null])
  })
})

describe('RPO-9: the REST API of GitLab through a relay', () => {
  test('a project by its path or its number', () => {
    expect(read('gitlab', 'GET', '/api/v4/projects/plant%2Fline%2Fcontrol')).toEqual({ repository: 'plant/line/control', id: null, git: null, writes: false, path: '/api/v4/projects/plant%2Fline%2Fcontrol' })
    expect(read('gitlab', 'GET', '/api/v4/projects/42/repository/tree?ref=main&recursive=true')).toEqual({ repository: '', id: 42, git: null, writes: false, path: '/api/v4/projects/42/repository/tree?ref=main&recursive=true' })
  })

  test('what is called here', () => {
    for (const rest of ['', '/repository/branches?per_page=100', '/repository/branches/feature%2Fx', '/repository/files/docs%2Fa.md?ref=main', '/repository/merge_base?refs[]=a&refs[]=b', '/repository/commits/abcdef12/statuses', '/merge_requests/7/notes', '/merge_requests/7/approvals', '/issues/3', '/pipelines/9921/jobs?per_page=100&page=1', '/pipelines/9921/trigger_jobs?per_page=100', '/pipelines/9921/bridges?per_page=100', '/pipelines/9921/test_report', '/jobs/41/trace', '/templates/merge_requests?per_page=100', '/templates/merge_requests/Bug%20fix'])
      expect([rest, read('gitlab', 'GET', `/api/v4/projects/42${rest}`)?.path]).toEqual([rest, `/api/v4/projects/42${rest}`])
    for (const [method, rest] of [['POST', '/merge_requests'], ['PUT', '/merge_requests/7'], ['PUT', '/merge_requests/7/merge'], ['POST', '/merge_requests/7/notes'], ['PUT', '/merge_requests/7/notes/9'], ['POST', `/statuses/${'a'.repeat(40)}`], ['POST', '/repository/commits'], ['POST', '/repository/branches']] as const)
      expect([rest, read('gitlab', method, `/api/v4/projects/42${rest}`)]).toEqual([rest, expect.objectContaining({ writes: true })])
    expect(read('gitlab', 'HEAD', '/api/v4/projects/42/repository/files/a%2Fb.md?ref=main')).toMatchObject({ writes: false })
    expect(read('gitlab', 'GET', '/api/v4/user')).toEqual({ own: 'gitlab_user', path: '/api/v4/user' })
  })

  test('the automatic review: comments beside the lines, their conversations, the sign at a comment, and whether one account may push', () => {
    const id = 'b'.repeat(40)
    for (const [method, rest] of [['POST', '/merge_requests/7/discussions'], ['PUT', `/merge_requests/7/discussions/${id}`], ['POST', `/merge_requests/7/discussions/${id}/notes`], ['POST', '/merge_requests/7/notes/9/award_emoji']] as const)
      expect([rest, read('gitlab', method, `/api/v4/projects/42${rest}`)]).toEqual([rest, expect.objectContaining({ writes: true, path: `/api/v4/projects/42${rest}` })])
    for (const rest of ['/members/all/31', '/events?action=pushed&sort=desc&per_page=100&page=1', '/merge_requests?state=opened&per_page=100', '/merge_requests/7/versions', '/merge_requests/7/versions/3', '/merge_requests/7/discussions?per_page=100&page=2']) expect([rest, read('gitlab', 'GET', `/api/v4/projects/42${rest}`)]).toEqual([rest, expect.objectContaining({ writes: false })])
    // an approval says that it is one: only a rule of the organisation gives it (PRQ-9), and a workspace is refused by this sign
    for (const what of ['approve', 'unapprove']) expect(readGitRequest('gitlab', 'POST', `/api/v4/projects/42/merge_requests/7/${what}`)).toMatchObject({ writes: true, approves: true })
    expect(readGitRequest('gitlab', 'POST', '/api/v4/projects/42/merge_requests/7/notes')).not.toHaveProperty('approves')
    // never the rules of approvals, the end of a merge request's own state, or the list of the people
    for (const [method, rest] of [
      ['POST', '/merge_requests/7/approvals'],
      ['POST', '/merge_requests/7/approval_rules'],
      ['POST', '/merge_requests/7/award_emoji'],
      ['POST', '/merge_requests/7/discussions?resolved=true'],
      ['PUT', '/merge_requests/7/discussions'],
      ['PUT', `/merge_requests/7/discussions/${id}/notes`],
      ['PUT', `/merge_requests/7/discussions/${id}/notes/9`],
      ['DELETE', '/merge_requests/7/notes/9'],
      ['POST', '/merge_requests/7/notes/9/award_emoji/1'],
      ['GET', '/members/all'],
      ['GET', '/members/all?query=ada'],
      ['GET', '/members/31'],
      ['POST', '/members/all/31'],
      ['POST', '/events'],
      ['GET', '/events/31'],
      ['PUT', '/members/all/31'],
    ] as const)
      expect([method, rest, read('gitlab', method, `/api/v4/projects/42${rest}`)]).toEqual([method, rest, null])
  })

  test('what a token can do and nobody here may: passwords, webhooks, people, tokens, other projects, files, being somebody else', () => {
    for (const [method, path] of [
      ['GET', '/projects/42/variables'],
      ['GET', '/projects/42/hooks'],
      ['POST', '/projects/42/hooks'],
      ['GET', '/projects/42/members'],
      ['POST', '/projects/42/access_tokens'],
      ['GET', '/projects/42/export/download'],
      ['GET', '/projects/42/jobs/artifacts/main/raw/a'],
      ['GET', '/projects/42/jobs/41/artifacts'],
      ['GET', '/projects/42/templates/issues/Bug'],
      ['GET', '/projects/42/templates/merge_requests/a/b'],
      ['POST', '/projects/42/templates/merge_requests'],
      ['GET', '/projects/42/pipelines/9921/variables'],
      ['POST', '/projects/42/jobs/41/retry'],
      ['POST', '/projects/42/pipelines/9921/cancel'],
      ['PUT', '/projects/42'],
      ['HEAD', '/projects/42/repository/tree'],
      ['HEAD', '/projects/42'],
      ['DELETE', '/projects/42/repository/branches/main'],
      ['PUT', '/projects/42/repository/files/a.md'],
      ['POST', '/projects/42/merge_requests/7/notes/../../../variables'],
      ['GET', '/projects/42/repository/files/%2E%2E%2F%2E%2E%2Fvariables'],
      ['GET', '/projects/42/merge_requests/%2e%2e/variables'],
      ['GET', '/projects/42/repository/tree?sudo=root'],
      ['GET', '/projects/42/repository/tree?Private_Token=x'],
      ['GET', '/projects/plant'],
      ['GET', '/projects/plant%2F..%2Fsecret'],
      ['GET', '/projects/plant%252Fcontrol'],
      ['GET', '/projects'],
      ['GET', '/groups/1/projects'],
      ['GET', '/users'],
      ['GET', '/user?sudo=root'],
      ['POST', '/user/keys'],
      ['GET', '/../../admin'],
      ['GET', ''],
    ] as const)
      expect([method, path, read('gitlab', method, `/api/v4${path}`)]).toEqual([method, path, null])
    expect(read('generic', 'GET', '/api/v4/user')).toBeNull()
  })
})

describe('RPO-9: the REST API of a Bitbucket server through a relay', () => {
  const at = '/rest/api/latest/projects/PLANT/repos/control'
  test('what is called here', () => {
    for (const rest of ['', '/default-branch', '/commits/abcdef/merge-base?otherCommitId=b', '/compare/changes?from=a&to=b', '/pull-requests/7/activities?limit=500', '/pull-requests/7/merge', '/settings/pull-requests']) expect([rest, read('bitbucket', 'GET', at + rest)]).toEqual([rest, expect.objectContaining({ repository: 'PLANT/control', writes: false, path: at + rest })])
    for (const [method, rest] of [['POST', '/branches'], ['POST', '/pull-requests'], ['PUT', '/pull-requests/7'], ['POST', '/pull-requests/7/merge?version=2'], ['POST', '/pull-requests/7/reopen?version=3'], ['POST', '/pull-requests/7/comments'], ['PUT', '/pull-requests/7/comments/3'], ['POST', `/commits/${'b'.repeat(40)}/builds`]] as const)
      expect([rest, read('bitbucket', method, at + rest)]).toEqual([rest, expect.objectContaining({ writes: true })])
    expect(read('bitbucket', 'GET', '/rest/api/latest/repos?permission=REPO_WRITE&limit=1000')).toBeNull()
    expect(read('bitbucket', 'GET', `/rest/build-status/latest/commits/${'b'.repeat(40)}?limit=100`)).toMatchObject({ own: 'bitbucket_builds' })
  })

  test('the sign at a comment, which has an API of its own', () => {
    const likes = '/rest/comment-likes/latest/projects/PLANT/repos/control/pull-requests/7/comments/3/reactions'
    expect(read('bitbucket', 'PUT', `${likes}/eyes`)).toEqual({ repository: 'PLANT/control', id: null, git: null, writes: true, path: `${likes}/eyes` })
    for (const [method, path] of [['PUT', `${likes}/thumbsup`], ['GET', likes], ['DELETE', `${likes}/eyes`], ['PUT', '/rest/comment-likes/latest/projects/PLANT/repos/control/pull-requests/7'], ['GET', '/rest/comment-likes/latest/projects/PLANT/repos/control'], ['PUT', '/rest/comment-likes/latest/emoticons/eyes'], ['PUT', `${at}/pull-requests/7/comments/3/reactions/eyes`], ['PUT', '/rest/comment-likes/latest/projects/PLANT/repos/%2e%2e/pull-requests/7/comments/3/reactions/eyes']] as const)
      expect([method, path, read('bitbucket', method, path)]).toEqual([method, path, null])
  })

  test('and nothing else', () => {
    for (const [method, path] of [['GET', '/rest/api/latest/projects/PLANT/repos'], ['GET', '/rest/api/latest/admin/users'], ['GET', `${at}/webhooks`], ['POST', `${at}/webhooks`], ['GET', `${at}/permissions/users`], ['PUT', at], ['PUT', `${at}/browse/a.md`], ['POST', '/rest/access-tokens/latest/users/max'], ['GET', '/rest/api/1.0/projects/PLANT/repos/control/webhooks'], ['GET', '/rest/api/latest/projects/PLANT/repos/a%2Fb'], ['GET', '/plugins/servlet/anything']] as const)
      expect([method, path, read('bitbucket', method, path)]).toEqual([method, path, null])
  })
})

describe('RPO-9: another repository than the one of the path', () => {
  test('cannot be named in the query', () => {
    for (const query of ['from_project_id=9', 'from=a&to=b&from_project_id=9', 'FROM_PROJECT_ID=9', 'from%5Fproject%5Fid=9', 'from_project_id[]=9', '%20from_project_id=9', 'start_project=9', 'from=a;from_project_id=9'])
      expect([query, read('gitlab', 'GET', `/api/v4/projects/42/repository/compare?${query}`)]).toEqual([query, null])
    expect(read('bitbucket', 'GET', '/rest/api/latest/projects/PLANT/repos/control/compare/changes?from=a&to=b&fromRepo=SECRET%2Fpay')).toBeNull()
  })
  test('nor in that of a request that changes something, which a server reads like what is sent along', () => {
    for (const query of ['target_project_id=9', 'title=x', 'version=2&x=1', '_method=DELETE']) expect([query, read('gitlab', 'POST', `/api/v4/projects/42/merge_requests?${query}`)]).toEqual([query, null])
    expect(read('bitbucket', 'POST', '/rest/api/latest/projects/PLANT/repos/control/pull-requests/7/merge?version=x')).toBeNull()
  })
  test('nor by the part of a path that some servers cut off', () => {
    for (const path of ['/projects/PLANT/repos/control/browse/..;/..;/pay/browse', '/projects/PLANT/repos/control/browse/;/a', '/projects/PLANT/repos/control;x/browse', '/projects/PLANT;x/repos/control']) expect([path, read('bitbucket', 'GET', `/rest/api/latest${path}`)]).toEqual([path, null])
    expect(read('gitlab', 'GET', '/plant/control/..;/pay.git/info/refs?service=git-upload-pack')).toBeNull()
    // a file can have such a name
    expect(read('gitlab', 'GET', '/api/v4/projects/42/repository/files/a%3Bb.md?ref=main')).not.toBeNull()
  })
})

describe('RPO-9: what a request sends along', () => {
  test('stays with its repository', () => {
    expect(bodyStays('application/json', json({ source_branch: 'a', target_branch: 'main', title: 'x' }))).toBe(true)
    expect(bodyStays('application/json; charset=utf-8', json({ fromRef: { id: 'refs/heads/a' }, toRef: { id: 'refs/heads/main' } }))).toBe(true)
    expect(bodyStays(undefined, null)).toBe(true)
    expect(bodyStays('application/json', json({ source_branch: 'a', target_project_id: 7 }))).toBe(false)
    expect(bodyStays('application/json', json({ toRef: { id: 'refs/heads/main', repository: { slug: 'other', project: { key: 'SECRET' } } } }))).toBe(false)
    expect(bodyStays('application/json', json({ body: 'x', sudo: 'root' }))).toBe(false)
    expect(bodyStays('application/json', json({ branch: 'a', start_project: 'secret/pay', start_branch: 'main', actions: [] }))).toBe(false)
  })
  test('is JSON, which can be read, and nothing else', () => {
    expect(bodyStays('application/x-www-form-urlencoded', new TextEncoder().encode('target_project_id=7'))).toBe(false)
    expect(bodyStays('application/json', new TextEncoder().encode('target_project_id=7'))).toBe(false)
    expect(bodyStays('application/json', json(['a']))).toBe(false)
    expect(bodyStays('application/json', new Uint8Array([0xff, 0xfe]))).toBe(false)
  })
})

describe('RPO-9: the list of the relay\'s file', () => {
  const rules = [{ path: 'Plant/*', push: true }, { path: 'plant/line/*', push: false }, { path: 'plant/line/control', push: true }]
  test('a repository\'s own line, then the nearest group\'s', () => {
    expect(ruleOf('gitlab', rules, 'plant/tools')?.push).toBe(true)
    expect(ruleOf('gitlab', rules, 'plant/line/sensors')?.push).toBe(false)
    expect(ruleOf('gitlab', rules, 'PLANT/Line/Control')?.push).toBe(true)
  })
  test('a name that only begins like one is not listed', () => {
    for (const name of ['plant', 'plant/', 'planted/tools', 'other/plant/tools', '']) expect([name, ruleOf('gitlab', rules, name)]).toEqual([name, null])
  })
  test('a server of another kind tells small letters from capital ones', () => {
    expect(ruleOf('generic', [{ path: 'srv/Tools.git', push: false }], 'srv/tools.git')).toBeNull()
  })
})
