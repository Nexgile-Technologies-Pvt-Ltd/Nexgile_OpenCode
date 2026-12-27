/**
 * PRJ-01: the New project form's rules (Create gating, drafts, what is sent).
 */
import { describe, it, expect } from 'bun:test'
import type { ProjectFolderCheck } from '@nexgile/shared/projects/types'
import {
  addDraftFiles,
  buildCreateProjectInput,
  createBlocker,
  emptyProjectDraft,
  folderBaseName,
  githubCheckFolder,
  githubCheckNeeded,
  githubProblemKey,
  githubReadyKey,
  importCandidates,
  isDraftWorthKeeping,
  parseProjectDraft,
  wantsPullRequests,
  type ProjectDraft,
} from '../project-draft'

const draft = (patch: Partial<ProjectDraft>): ProjectDraft => ({ ...emptyProjectDraft('scratch'), ...patch })
const passed = (path: string): ProjectFolderCheck => ({ path, readable: true, isGitRepository: false, problems: [], checkedAt: 1 })
const failed = (path: string): ProjectFolderCheck => ({ path, readable: false, isGitRepository: false, problems: [{ code: 'missing' }], checkedAt: 1 })

describe('githubCheckFolder', () => {
  it('checks gh in the folder, and without it once that folder was found unusable', () => {
    expect(githubCheckFolder('/work/app', null, null)).toBe('/work/app')
    expect(githubCheckFolder('/work/app', passed('/work/app'), '/work/app')).toBe('/work/app')
    expect(githubCheckFolder('/work/app', failed('/work/app'), '/work/app')).toBe('')
    // The answer was for the path typed before
    expect(githubCheckFolder('/work/app2', failed('/work/app'), '/work/app')).toBe('/work/app2')
  })
})

describe('"Before you start" in the cloud (#1113)', () => {
  const repository = (path: string): ProjectFolderCheck => ({ ...passed(path), isGitRepository: true })

  it('asks about pull requests only once the folder is known to be a repository', () => {
    expect(githubCheckNeeded(true, '', null, null)).toBe(false)
    expect(githubCheckNeeded(true, '/w/app', null, null)).toBe(false)
    expect(githubCheckNeeded(true, '/w/app', passed('/w/app'), '/w/app')).toBe(false)
    expect(githubCheckNeeded(true, '/w/app', repository('/w/old'), '/w/old')).toBe(false)
    expect(githubCheckNeeded(true, '/w/app', repository('/w/app'), '/w/app')).toBe(true)
    // On the desktop the person's own gh is checked from the start
    expect(githubCheckNeeded(false, '', null, null)).toBe(true)
  })

  it('names the kind of request, and sends nobody to "gh auth login"', () => {
    expect(githubReadyKey({ requests: 'gitlab' }, true)).toBe('newProject.checkMergeRequestsReady')
    expect(githubReadyKey({ requests: 'bitbucket' }, true)).toBe('newProject.checkPullRequestsReady')
    expect(githubReadyKey({}, true)).toBe('newProject.checkPullRequestsReady')
    expect(githubReadyKey({}, false)).toBe('newProject.checkGhReady')
    expect(githubProblemKey({ problem: 'gh-signed-out' }, true)).toBe('newProject.problem.no-pull-requests')
    // A repository without a remote says so in the cloud too, where nobody's `gh` is to blame
    expect(githubProblemKey({ problem: 'no-remote' }, true)).toBe('newProject.problem.no-remote')
    expect(githubProblemKey({ problem: 'no-remote' }, false)).toBe('newProject.problem.no-remote')
    expect(githubProblemKey({ requests: 'none' }, true)).toBe('newProject.problem.read-only-copy')
    expect(githubProblemKey({ problem: 'gh-signed-out' }, false)).toBe('newProject.problem.gh-signed-out')
  })
})

describe('createBlocker', () => {
  it('needs a name', () => {
    expect(createBlocker(draft({ name: '  ' }), null, null)).toBe('name-required')
    expect(createBlocker(draft({ name: 'App' }), null, null)).toBeNull()
  })

  it('"Use an existing folder" needs the folder', () => {
    expect(createBlocker(draft({ mode: 'folder', name: 'App' }), null, null)).toBe('folder-required')
  })

  it('"Import from project" needs the source', () => {
    expect(createBlocker(draft({ mode: 'import', name: 'App' }), null, null)).toBe('source-required')
    expect(createBlocker(draft({ mode: 'import', name: 'App', sourceProjectId: 'proj_1' }), null, null)).toBeNull()
  })

  it('a folder must pass "Before you start" for that same path before Create', () => {
    const d = draft({ mode: 'folder', name: 'App', workingDirectory: '/a' })
    expect(createBlocker(d, null, null)).toBe('folder-unchecked')
    expect(createBlocker(d, passed('/old'), '/old')).toBe('folder-unchecked')
    expect(createBlocker(d, failed('/a'), '/a')).toBe('folder-unreadable')
    expect(createBlocker(d, passed('/a'), '/a')).toBeNull()
  })

  it('a git warning does not block', () => {
    const d = draft({ mode: 'folder', name: 'App', workingDirectory: '/a' })
    const warned: ProjectFolderCheck = { ...passed('/a'), isGitRepository: true, problems: [{ code: 'git-unavailable' }] }
    expect(createBlocker(d, warned, '/a')).toBeNull()
  })
})

describe('Instructions limit and Goal (PRJ-02)', () => {
  it('blocks Create while the instructions are over 16,000 characters', () => {
    expect(createBlocker(draft({ name: 'App', details: 'x'.repeat(16_001) }), null, null)).toBe('instructions-too-long')
    expect(createBlocker(draft({ name: 'App', details: 'x'.repeat(16_000) }), null, null)).toBeNull()
  })

  it('sends the goal as one line, keeps it in drafts, and leaves an empty one out', () => {
    expect(buildCreateProjectInput(draft({ name: 'App', goal: ' Ship\n v2 ' }))).toEqual({ name: 'App', goal: 'Ship v2' })
    expect(buildCreateProjectInput(draft({ name: 'App', goal: '  ' }))).toEqual({ name: 'App' })
    expect(isDraftWorthKeeping(draft({ goal: 'Ship v2' }))).toBe(true)
    expect(parseProjectDraft({ mode: 'scratch', goal: 'Ship v2', savedAt: 1 })).toMatchObject({ goal: 'Ship v2' })
  })
})

describe('drafts', () => {
  it('keeps a form only when something was typed or picked', () => {
    expect(isDraftWorthKeeping(emptyProjectDraft('folder'))).toBe(false)
    expect(isDraftWorthKeeping(draft({ name: 'x' }))).toBe(true)
    expect(isDraftWorthKeeping(draft({ details: 'x' }))).toBe(true)
    expect(isDraftWorthKeeping(draft({ workingDirectory: '/x' }))).toBe(true)
    expect(isDraftWorthKeeping(draft({ files: ['/f'] }))).toBe(true)
    expect(isDraftWorthKeeping(draft({ mode: 'import', sourceProjectId: 'p' }))).toBe(true)
  })

  it('reads stored drafts defensively', () => {
    expect(parseProjectDraft(null)).toBeNull()
    expect(parseProjectDraft({ mode: 'folder' })).toBeNull()
    expect(parseProjectDraft({ mode: 'weird', name: 'A', files: ['/f', 3], savedAt: 5 })).toEqual({
      mode: 'scratch', name: 'A', workingDirectory: '', details: '', files: ['/f'], savedAt: 5,
    })
  })
})

describe('buildCreateProjectInput', () => {
  it('sends the folder, instructions and files (copied by path)', () => {
    expect(buildCreateProjectInput(draft({
      mode: 'folder', name: ' App ', workingDirectory: ' /code/app ', details: ' Use bun ', files: ['/tmp/a.md', 'C:\\docs\\b.pdf'],
    }))).toEqual({
      name: 'App',
      workingDirectory: '/code/app',
      details: 'Use bun',
      assets: [{ filename: 'a.md', sourcePath: '/tmp/a.md' }, { filename: 'b.pdf', sourcePath: 'C:\\docs\\b.pdf' }],
    })
  })

  it('sends the project to import from only in import mode', () => {
    expect(buildCreateProjectInput(draft({ mode: 'import', name: 'A', sourceProjectId: 'proj_1' })).copyFromProjectId).toBe('proj_1')
    expect(buildCreateProjectInput(draft({ mode: 'scratch', name: 'A', sourceProjectId: 'proj_1' })).copyFromProjectId).toBeUndefined()
  })
})

describe('helpers', () => {
  it('names a project after its folder', () => {
    expect(folderBaseName('/Users/me/my-app/')).toBe('my-app')
    expect(folderBaseName('C:\\code\\site')).toBe('site')
  })

  it('adds picked files once, in order', () => {
    expect(addDraftFiles(['/a'], ['/b', '/a', '/c', '/b'])).toEqual(['/a', '/b', '/c'])
  })

  it('lists active projects newest first when browsing and exact names first when searching', () => {
    const p = (id: string, name: string, updatedAt: number, archivedAt?: number) => ({ config: { id, name, createdAt: 0, updatedAt, archivedAt } })
    const all = [p('1', 'Alpha', 1), p('2', 'Beta', 3), p('3', 'Alphabet', 2), p('4', 'Old alpha', 9, 5)]
    expect(importCandidates(all, '').map(x => x.config.id)).toEqual(['2', '3', '1'])
    expect(importCandidates(all, 'ALPHA').map(x => x.config.id)).toEqual(['1', '3'])
  })
})

// THR-02 (#143): "Threads open pull requests on GitHub", ticked to start with.
describe('Threads open pull requests on GitHub', () => {
  it('starts ticked, and goes to the server only while Threads is on', () => {
    expect(wantsPullRequests(emptyProjectDraft('folder'))).toBe(true)
    expect(buildCreateProjectInput(draft({ name: 'App' }), { threads: true })).toEqual({ name: 'App', threadsOpenPullRequests: true })
    expect(buildCreateProjectInput(draft({ name: 'App', threadsOpenPullRequests: false }), { threads: true }))
      .toEqual({ name: 'App', threadsOpenPullRequests: false })
    expect(buildCreateProjectInput(draft({ name: 'App', threadsOpenPullRequests: false }))).toEqual({ name: 'App' })
  })

  it('keeps an unticked switch in a draft, and alone it is no draft', () => {
    expect(parseProjectDraft({ mode: 'folder', name: 'App', threadsOpenPullRequests: false, savedAt: 1 }))
      .toMatchObject({ threadsOpenPullRequests: false })
    expect(parseProjectDraft({ mode: 'folder', name: 'App', threadsOpenPullRequests: true, savedAt: 1 })?.threadsOpenPullRequests).toBeUndefined()
    expect(isDraftWorthKeeping(draft({ threadsOpenPullRequests: false }))).toBe(false)
    // A half-filled form is kept as a Draft row, the switch with it.
    expect(isDraftWorthKeeping(draft({ name: 'Half', threadsOpenPullRequests: false }))).toBe(true)
  })
})
