/**
 * ART-46 (#279): a page reads its project's files, read-only: only inside the folder, never a
 * file that may hold secrets (also where a link leads), with Windows path rules.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import nodePath, { join } from 'node:path'
import {
  FILES_READ_MAX_BYTES,
  ProjectFilesError,
  isInsideFolder,
  isSecretFilePath,
  listProjectFiles,
  projectNameOf,
  projectPathOf,
  readProjectFile,
} from '../project-files'

let base: string
let project: string
let outside: string

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'project-files-'))
  project = join(base, 'project')
  outside = join(base, 'outside')
  mkdirSync(join(project, 'reports'), { recursive: true })
  mkdirSync(join(project, 'keys'), { recursive: true })
  mkdirSync(join(project, 'node_modules', 'pkg'), { recursive: true })
  mkdirSync(join(project, '.git'), { recursive: true })
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(project, 'README.md'), '# Project\n')
  writeFileSync(join(project, '.env'), 'TOKEN=not-for-pages\n')
  writeFileSync(join(project, '.env.local'), 'TOKEN=not-for-pages\n')
  writeFileSync(join(project, 'server.pem'), 'certificate\n')
  writeFileSync(join(project, 'keys', 'deploy.txt'), 'secret\n')
  writeFileSync(join(project, 'reports', 'tests.csv'), 'name,result\nlogin,pass\n')
  writeFileSync(join(project, 'node_modules', 'pkg', 'index.js'), '')
  writeFileSync(join(outside, 'notes.txt'), 'outside the project\n')
  writeFileSync(join(outside, 'creds.txt'), 'outside the project\n')
  // A link that leads outside, and a harmless name that leads to a secret
  symlinkSync(join(outside, 'notes.txt'), join(project, 'notes-link.txt'))
  symlinkSync(join(project, '.env'), join(project, 'settings.txt'))
  symlinkSync(join(project, 'reports'), join(project, 'reports-link'))
})

afterEach(() => {
  rmSync(base, { recursive: true, force: true })
})

const failure = async (promise: Promise<unknown>): Promise<ProjectFilesError> => {
  try {
    await promise
  } catch (error) {
    if (error instanceof ProjectFilesError) return error
    throw error
  }
  throw new Error('expected a refusal')
}

describe('isSecretFilePath', () => {
  it('flags .env files, keys and certificates, credentials and secret folders, in any case', () => {
    for (const path of [
      '.env', '.env.local', 'app/.env.production', 'prod.env', '.ENV', 'server.pem', 'tls/site.KEY', 'cert.p12', 'store.pfx', 'release.jks',
      'id_rsa', 'home/.ssh/id_ed25519', 'id_rsa_work', '.npmrc', '.netrc', 'credentials.json', '.git-credentials',
      'keys/deploy.txt', 'private/notes.md', 'Secrets/a.json', 'a\\.aws\\config', 'x/.gnupg/pubring', 'keys',
    ]) expect({ path, secret: isSecretFilePath(path) }).toEqual({ path, secret: true })
  })

  it('leaves ordinary files alone', () => {
    for (const path of ['README.md', 'src/env.ts', 'environment.md', 'keyboard.ts', 'docs/private-beta.md', 'monkeys/a.txt', 'id_rsa.pub.md', 'reports/tests.csv', '.'])
      expect({ path, secret: isSecretFilePath(path) }).toEqual({ path, secret: false })
  })
})

describe('where a path lands, by its spelling', () => {
  it('stays inside the project (POSIX)', () => {
    const rules = nodePath.posix
    expect(projectPathOf('/p', undefined, rules)).toBe('/p')
    expect(projectPathOf('/p', '', rules)).toBe('/p')
    expect(projectPathOf('/p', 'a/b.txt', rules)).toBe('/p/a/b.txt')
    expect(projectPathOf('/p', './a/../b.txt', rules)).toBe('/p/b.txt')
    for (const bad of ['..', '../x', 'a/../../x', '/etc/passwd', 'a\0b', 'x'.repeat(1025), 42, {}]) {
      expect({ bad, at: projectPathOf('/p', bad, rules) }).toEqual({ bad, at: undefined })
    }
    expect(projectNameOf('/p', '/p/a/b.txt', rules)).toBe('a/b.txt')
    expect(projectNameOf('/p', '/p', rules)).toBe('.')
  })

  it('follows Windows rules: drives, UNC and device paths, streams, either slash', () => {
    const rules = nodePath.win32
    expect(projectPathOf('C:\\work\\app', 'src\\a.ts', rules)).toBe('C:\\work\\app\\src\\a.ts')
    expect(projectPathOf('C:\\work\\app', 'src/a.ts', rules)).toBe('C:\\work\\app\\src\\a.ts')
    expect(projectNameOf('C:\\work\\app', 'C:\\work\\app\\src\\a.ts', rules)).toBe('src/a.ts')
    // Case does not matter to a Windows path
    expect(isInsideFolder('C:\\Work\\App', 'c:\\work\\app\\a.txt', rules)).toBe(true)
    for (const bad of [
      '..\\secret.txt', 'src\\..\\..\\x', 'D:\\other\\a.txt', 'D:a.txt', 'C:\\work\\apps\\x', '\\\\server\\share\\a.txt', '//server/share/a.txt',
      '\\\\?\\C:\\work\\app\\a.txt', '\\\\.\\pipe\\x', 'a.txt:hidden', 'a.txt::$DATA',
    ]) expect({ bad, at: projectPathOf('C:\\work\\app', bad, rules) }).toEqual({ bad, at: undefined })
  })

  it('a filesystem root holds nothing', () => {
    expect(isInsideFolder('/', '/etc/passwd', nodePath.posix)).toBe(false)
    expect(isInsideFolder('C:\\', 'C:\\Windows\\win.ini', nodePath.win32)).toBe(false)
  })
})

describe('listProjectFiles', () => {
  it('lists the folder without secrets or links that lead outside', async () => {
    const listed = await listProjectFiles(project)
    expect(listed.path).toBe('.')
    expect(listed.truncated).toBe(false)
    expect(listed.entries.map((entry) => entry.path)).toEqual(['.git', 'README.md', 'node_modules', 'reports', 'reports-link'])
    expect(listed.entries.find((entry) => entry.path === 'README.md')).toEqual({ path: 'README.md', name: 'README.md', kind: 'file', size: 10 })
  })

  it('walks into subfolders with recursive, but not into hidden, dependency or linked folders', async () => {
    const listed = await listProjectFiles(project, { recursive: true })
    expect(listed.entries.map((entry) => entry.path)).toEqual(['.git', 'README.md', 'node_modules', 'reports', 'reports-link', 'reports/tests.csv'])
    expect((await listProjectFiles(project, { path: 'node_modules' })).entries.map((entry) => entry.path)).toEqual(['node_modules/pkg'])
  })

  it('answers a secret folder, a path outside and a file as it does', async () => {
    expect((await failure(listProjectFiles(project, { path: 'keys' }))).code).toBe('not_found')
    expect((await failure(listProjectFiles(project, { path: '..' }))).code).toBe('not_found')
    expect((await failure(listProjectFiles(project, { path: 'README.md' }))).code).toBe('bad_request')
    expect((await failure(listProjectFiles(undefined))).code).toBe('unavailable')
    expect((await failure(listProjectFiles(join(base, 'gone')))).code).toBe('unavailable')
  })
})

describe('readProjectFile', () => {
  it('reads a file, from an offset', async () => {
    const read = await readProjectFile(project, 'reports/tests.csv')
    expect(read.bytes.toString('utf8')).toBe('name,result\nlogin,pass\n')
    expect(read).toMatchObject({ path: 'reports/tests.csv', size: 23, offset: 0, truncated: false })
    const part = await readProjectFile(project, 'reports/tests.csv', { offset: 12, length: 5 })
    expect(part.bytes.toString('utf8')).toBe('login')
    expect(part.truncated).toBe(true)
    expect((await readProjectFile(project, 'reports-link/tests.csv')).path).toBe('reports-link/tests.csv')
  })

  it('answers .env, a secret behind a harmless name and a file outside as missing', async () => {
    for (const path of ['.env', '.env.local', 'server.pem', 'keys/deploy.txt', 'settings.txt', 'notes-link.txt', '../outside/creds.txt', join(outside, 'creds.txt'), 'no-such.txt']) {
      const error = await failure(readProjectFile(project, path))
      expect({ path, code: error.code, message: error.message }).toEqual({ path, code: 'not_found', message: 'There is no such file in this project.' })
    }
  })

  it('reads at most 1 MiB at a time and checks offsets', async () => {
    writeFileSync(join(project, 'big.log'), Buffer.alloc(FILES_READ_MAX_BYTES + 10, 97))
    const read = await readProjectFile(project, 'big.log', { length: FILES_READ_MAX_BYTES * 4 })
    expect(read.bytes.length).toBe(FILES_READ_MAX_BYTES)
    expect(read.truncated).toBe(true)
    expect((await readProjectFile(project, 'big.log', { offset: FILES_READ_MAX_BYTES })).bytes.length).toBe(10)
    expect((await failure(readProjectFile(project, 'big.log', { offset: -1 }))).code).toBe('bad_request')
    expect((await failure(readProjectFile(project, 'reports'))).code).toBe('bad_request')
  })
})
