/**
 * THR-13 (#154): the rules of a thread across several repositories and of a folder request:
 * which repositories `start_thread` may give, which folders a thread may ask for, what it may read
 * before and after the person answers, and the section that links a thread's pull requests.
 */

import { describe, expect, it } from 'bun:test'
import {
  closedFolders,
  deniedOnlyChange,
  folderAnswerText,
  folderHolds,
  folderRequestRefusal,
  folderRequestWaitText,
  homeForm,
  linksAll,
  normalFolder,
  threadFolderRefusal,
  threadOwnFolders,
  threadPullRequests,
  threadReposText,
  threadRepositories,
  withLinkedPullRequests,
  type ThreadFolderAccess,
} from '../folders.ts'
import { threadState } from '../state.ts'
import { needsYouKeys } from '../overview.ts'
import type { ThreadPr, ThreadRecord } from '../types.ts'

const AT = '2026-11-10T10:00:00.000Z'
const pr = (repo: string, number: number): ThreadPr => ({ number, url: `https://github.com/${repo}/pull/${number}`, repo, title: 't', state: 'open', checks: 'none', review: 'none', at: AT })

describe('folders as strings', () => {
  it('normalizes separators and trailing slashes, and tells what holds what', () => {
    expect(normalFolder('C:\\work\\api\\')).toBe('C:/work/api')
    expect(normalFolder('/')).toBe('/')
    expect(folderHolds('/work', '/work/api/src')).toBe(true)
    expect(folderHolds('/work', '/work')).toBe(true)
    expect(folderHolds('/work', '/workshop')).toBe(false)
    expect(homeForm('/home/me/x', '/home/me')).toBe('~/x')
    expect(homeForm('/srv/x', '/home/me')).toBe('/srv/x')
  })

  it('a thread works in its folder, its worktrees and the project\'s folder', () => {
    expect(threadOwnFolders({ folder: '/work/api', worktree: '/wt/api', workDir: '/wt/api/src', repos: [{ folder: '/work/web', worktree: '/wt/web', branch: 'b', base: 'main' }] }, '/work').sort())
      .toEqual(['/work', '/work/api', '/wt/api', '/wt/api/src', '/wt/web'].sort())
    expect(threadOwnFolders({ folder: 'none' })).toEqual([])
  })
})

describe('start_thread repositories', () => {
  const repos = new Set(['/work/api', '/work/web', '/work/docs'])
  const isRepo = (f: string) => repos.has(f)

  it('the first is the thread\'s own folder when the project\'s folder is not a repository', () => {
    expect(threadRepositories(['api', './web'], '/work', isRepo)).toEqual({ folder: '/work/api', repoFolders: ['/work/web'] })
  })

  it('all are other repositories when the project\'s folder is one itself', () => {
    expect(threadRepositories(['/work/x/api'], '/work/x', f => f === '/work/x' || f === '/work/x/api')).toEqual({ repoFolders: ['/work/x/api'] })
    expect(threadRepositories(['.'], '/work/x', () => true)).toEqual({ repoFolders: [] })
  })

  it('refuses a folder outside the project, one that is not a repository, and more than five', () => {
    expect(() => threadRepositories(['/elsewhere/api'], '/work', () => true)).toThrow('not in the project\'s folder')
    expect(() => threadRepositories(['lib'], '/work', isRepo)).toThrow('not a git repository')
    expect(() => threadRepositories(['a', 'b', 'c', 'd', 'e', 'f', 'g'], '/work', () => true)).toThrow('at most 5')
    expect(() => threadRepositories(['api'], '', isRepo)).toThrow('no folder')
  })
})

describe('folder requests', () => {
  const own = ['/work/shop', '/wt/shop']
  const base = { home: '/home/me', own, readFolders: [] as string[], access: 'read' as const }

  it('refuses what a thread cannot ask for', () => {
    expect(folderRequestRefusal('lib', base)).toContain('full path')
    expect(folderRequestRefusal('/', base)).toContain('whole disk')
    expect(folderRequestRefusal('/home/me', base)).toContain('whole home folder')
    expect(folderRequestRefusal('/work/shop/src', base)).toContain('already one of your folders')
    expect(folderRequestRefusal('/work', base)).toContain('holds your own folder')
    expect(folderRequestRefusal('/work/lib/x', { ...base, readFolders: ['/work/lib'] })).toContain('already')
    expect(folderRequestRefusal('/work/lib', { ...base, readFolders: Array.from({ length: 20 }, (_, i) => `/r/${i}`) })).toContain('at most 20')
    expect(folderRequestRefusal('/work/lib', base)).toBeNull()
    // Changes to a folder it may read are a new ask.
    expect(folderRequestRefusal('/work/lib', { ...base, readFolders: ['/work/lib'], access: 'change' })).toBeNull()
  })

  it('waits on the person (Needs you) once its turn ended, as a new thing in the Overview', () => {
    const thread = { id: 't', title: 'A', task: 'x', createdAt: AT, folder: '/work/shop', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [], sessionId: 's1', running: true, folderRequest: { id: 'fold_1', path: '/work/lib', reason: 'why', access: 'read', at: AT } } as ThreadRecord
    expect(threadState(thread)).toBe('working')
    expect(threadState({ ...thread, running: undefined })).toBe('needs_you')
    expect(needsYouKeys({ ...thread, running: undefined })).toContain('folder:fold_1')
  })

  it('a waiting or denied folder is closed until the person allows it', () => {
    const request = { id: 'f', path: '/work/lib/', reason: '', access: 'read' as const, at: AT }
    expect(closedFolders({ folderRequest: request })).toEqual(['/work/lib'])
    expect(closedFolders({ folderGrants: [{ path: '/work/lib', access: 'denied', at: AT }] })).toEqual(['/work/lib'])
    expect(closedFolders({ folderGrants: [{ path: '/work/lib', access: 'denied', at: AT }, { path: '/work/lib', access: 'read', at: AT }] })).toEqual([])
    // Asking to change a folder it may read leaves reading it open.
    expect(closedFolders({ folderRequest: { ...request, access: 'change' }, readFolders: ['/work/lib'] })).toEqual([])
  })

  it('denying a change leaves the reading that was allowed before', () => {
    const read = { path: '/work/lib', access: 'read' as const, at: AT }
    const denied = { path: '/work/lib', access: 'denied' as const, at: AT }
    const thread = { folderGrants: [read, denied], readFolders: ['/work/lib'] }
    expect(closedFolders(thread)).toEqual([])
    expect(deniedOnlyChange(thread, 1)).toBe(true)
    // a folder inside the allowed one
    expect(closedFolders({ folderGrants: [read, { ...denied, path: '/work/lib/src' }], readFolders: ['/work/lib'] })).toEqual([])
    // denied before the folder around it was allowed: it stays closed
    const later = { folderGrants: [{ ...denied, path: '/work/lib/private' }, read], readFolders: ['/work/lib'] }
    expect(closedFolders(later)).toEqual(['/work/lib/private'])
    expect(deniedOnlyChange(later, 0)).toBe(false)
    expect(folderAnswerText({ path: '/work/lib' }, 'deny', undefined, true)).toContain('You may still read')
    expect(folderRequestWaitText('/work/lib', true)).toContain('read that folder, as before, but not change it')
  })

  it('tells the thread to wait, and then what the person allowed', () => {
    expect(folderRequestWaitText('/work/lib')).toContain('End your turn now')
    expect(folderAnswerText({ path: '/work/lib' }, 'read')).toContain('allowed you to read /work/lib')
    expect(folderAnswerText({ path: '/work/lib' }, 'change', { worktree: '/wt/lib', branch: 'nexgile/thread-1/x', base: 'origin/main' }))
      .toContain('You have a git worktree of your own in that repository: /wt/lib')
    expect(folderAnswerText({ path: '/work/notes' }, 'change')).toContain('allowed changes in /work/notes')
    expect(folderAnswerText({ path: '/work/lib' }, 'deny')).toContain('did not allow /work/lib')
  })
})

describe('what a thread may read (pre-tool-use)', () => {
  const access: ThreadFolderAccess = { own: ['/work/shop'], read: ['/work/docs'], closed: ['/work/lib'], always: ['/home/me/.nexgile', '/tmp'] }
  const check = (tool: string, input: Record<string, unknown>, a = access) => threadFolderRefusal(tool, input, a, p => (p.startsWith('/') ? p : `/work/shop/${p}`))

  it('reads inside its own folders, those it was given and the app\'s own', () => {
    expect(check('Read', { file_path: '/work/shop/a.ts' })).toBeNull()
    expect(check('Read', { file_path: 'src/a.ts' })).toBeNull()
    expect(check('Grep', { pattern: 'x', path: '/work/docs' })).toBeNull()
    expect(check('read', { path: '/tmp/out.txt' })).toBeNull()
    expect(check('Glob', { pattern: '**/*.ts' })).toBeNull()
  })

  it('refuses reading elsewhere, and any use of a folder it asked for and was not allowed', () => {
    expect(check('Read', { file_path: '/etc/hosts' })).toContain('outside your folders')
    expect(check('Read', { file_path: '/work/lib/a.ts' })).toContain('not yours to use')
    expect(check('Write', { file_path: '/work/lib/a.ts' })).toContain('not yours to use')
    expect(check('Bash', { command: 'cat /work/lib/a.ts' })).toContain('not yours to use')
    expect(check('Bash', { command: 'cat /work/library/a.ts' })).toBeNull()
    // Writing elsewhere is left to the permission checks.
    expect(check('Write', { file_path: '/etc/x' })).toBeNull()
  })

  it('a thread with no folder of its own is not fenced in, only kept out of closed folders', () => {
    const none = { ...access, own: [] }
    expect(check('Read', { file_path: '/etc/hosts' }, none)).toBeNull()
    expect(check('Read', { file_path: '/work/lib/a' }, none)).toContain('not yours to use')
  })
})

describe('pull requests that link each other', () => {
  const all = [{ repo: 'acme/api', number: 5, url: 'https://github.com/acme/api/pull/5' }, { repo: 'acme/web', number: 9, url: 'https://github.com/acme/web/pull/9' }]

  it('adds a section linking the others, replaces it when the set changes, and leaves a lone PR alone', () => {
    const body = withLinkedPullRequests('Adds the items API.', all[0]!, all)
    expect(body).toContain('Adds the items API.')
    expect(body).toContain('- acme/web#9: https://github.com/acme/web/pull/9')
    expect(body).not.toContain('acme/api#5')
    expect(linksAll(body, all[0]!, all)).toBe(true)
    expect(withLinkedPullRequests(body, all[0]!, all)).toBe(body)
    const three = [...all, { repo: 'acme/docs', number: 2, url: 'https://github.com/acme/docs/pull/2' }]
    expect(linksAll(body, all[0]!, three)).toBe(false)
    const again = withLinkedPullRequests(body, all[0]!, three)
    expect(again.split("<!-- nexgile-linked-prs -->")).toHaveLength(2)
    expect(again).toContain('acme/docs#2')
    expect(withLinkedPullRequests('Body', all[0]!, [all[0]!])).toBe('Body')
  })

  it('a thread\'s pull requests are its own and each other repository\'s', () => {
    expect(threadPullRequests({ pr: pr('acme/api', 5), repos: [{ folder: '/w/web', worktree: '/wt/web', branch: 'b', base: 'main', pr: pr('acme/web', 9) }] }))
      .toEqual(all)
    expect(threadPullRequests({ repos: [] })).toEqual([])
  })

  it('the first message names each other repository\'s worktree and branch', () => {
    const text = threadReposText([{ folder: '/work/web', worktree: '/wt/web', branch: 'nexgile/thread-1/x', base: 'origin/main' }])
    expect(text).toContain('## Your other repositories')
    expect(text).toContain('- /work/web: work in /wt/web, on the branch `nexgile/thread-1/x` (made from `origin/main`)')
    expect(text).toContain('link the others')
    expect(threadReposText([])).toBe('')
  })
})
