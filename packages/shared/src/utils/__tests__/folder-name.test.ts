/**
 * A slug from a request or from a bundle somebody sent names one folder and never leads out of the folder that holds it:
 * "delete this source" with `../../x` removed whatever stood there, and with an empty name every source of the workspace.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deleteProject } from '../../projects/storage.ts'
import { deleteSkill } from '../../skills/storage.ts'
import { deleteSource } from '../../sources/storage.ts'
import { runDir, taskDir } from '../../tasks/storage.ts'
import { isFolderName } from '../folder-name.ts'

const NOT_NAMES = ['', '.', '..', '../../keep', '../keep', 'a/b', 'a\\b', '/etc', 'a\0b']

describe('the name of one folder', () => {
  let root: string
  let workspace: string
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'folder-name-'))
    workspace = join(root, 'ws')
    for (const kind of ['sources', 'skills', 'projects', 'tasks']) {
      mkdirSync(join(workspace, kind, 'mine'), { recursive: true })
      writeFileSync(join(workspace, kind, 'mine', 'config.json'), '{}')
    }
    mkdirSync(join(root, 'keep'))
    mkdirSync(join(workspace, 'keep'))
  })
  afterEach(() => { rmSync(root, { recursive: true, force: true }) })

  test('a path, dots or nothing are no name; letters of any script are', () => {
    for (const name of [...NOT_NAMES, undefined, null, 7]) expect(isFolderName(name)).toBe(false)
    for (const name of ['mine', 'a.b', '..a', 'Größe', '契約']) expect(isFolderName(name)).toBe(true)
  })

  test('deleting a source, a skill or a project by anything else removes nothing', () => {
    for (const name of NOT_NAMES) {
      expect(() => deleteSource(workspace, name)).toThrow('Invalid source')
      expect(() => deleteProject(workspace, name)).toThrow('Invalid project')
      expect(deleteSkill(workspace, name)).toBe(false)
      expect(() => taskDir(workspace, name)).toThrow('Invalid task')
      expect(() => runDir(workspace, 'mine', name)).toThrow('Invalid run')
    }
    for (const kept of [join(root, 'keep'), join(workspace, 'keep'), ...['sources', 'skills', 'projects'].map(kind => join(workspace, kind, 'mine', 'config.json'))]) {
      expect(existsSync(kept)).toBe(true)
    }
    deleteSource(workspace, 'mine')
    deleteProject(workspace, 'mine')
    expect(existsSync(join(workspace, 'sources', 'mine'))).toBe(false)
    expect(existsSync(join(workspace, 'projects', 'mine'))).toBe(false)
  })
})
