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
  importCandidates,
  isDraftWorthKeeping,
  parseProjectDraft,
  type ProjectDraft,
} from '../project-draft'

const draft = (patch: Partial<ProjectDraft>): ProjectDraft => ({ ...emptyProjectDraft('scratch'), ...patch })
const passed = (path: string): ProjectFolderCheck => ({ path, readable: true, isGitRepository: false, problems: [], checkedAt: 1 })
const failed = (path: string): ProjectFolderCheck => ({ path, readable: false, isGitRepository: false, problems: [{ code: 'missing' }], checkedAt: 1 })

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

  it('lists the other projects to import from, searchable, newest first, without archived ones', () => {
    const p = (id: string, name: string, updatedAt: number, archivedAt?: number) => ({ config: { id, name, createdAt: 0, updatedAt, archivedAt } })
    const all = [p('1', 'Alpha', 1), p('2', 'Beta', 3), p('3', 'Alphabet', 2), p('4', 'Old alpha', 9, 5)]
    expect(importCandidates(all, '').map(x => x.config.id)).toEqual(['2', '3', '1'])
    expect(importCandidates(all, 'ALPHA').map(x => x.config.id)).toEqual(['3', '1'])
  })
})
