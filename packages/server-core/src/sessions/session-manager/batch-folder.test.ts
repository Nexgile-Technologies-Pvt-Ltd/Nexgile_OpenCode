import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { batchFolderProblem } from './editor-commands'

describe('batchFolderProblem (/batch needs a git repository, MSH-09-11)', () => {
  it('refuses a session without a project folder', () => {
    expect(batchFolderProblem(undefined)).toContain('no project folder')
  })

  it('refuses a folder outside git, naming it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'batch-plain-'))
    try {
      expect(batchFolderProblem(dir)).toContain(`${dir} is not in one`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('accepts a repository and a folder inside one', () => {
    const repo = mkdtempSync(join(tmpdir(), 'batch-repo-'))
    try {
      mkdirSync(join(repo, '.git'))
      mkdirSync(join(repo, 'src'))
      expect(batchFolderProblem(repo)).toBeNull()
      expect(batchFolderProblem(join(repo, 'src'))).toBeNull()
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })
})
