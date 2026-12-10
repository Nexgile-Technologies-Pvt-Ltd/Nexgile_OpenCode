import { afterEach, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, watch, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mirrorFolder } from '../mirror-folder'

const WINDOWS = process.platform === 'win32'
const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mirror-folder-test-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

/** Every path under `dir` with its text (folders end in /) */
function tree(dir: string, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name)
    if (lstatSync(full).isDirectory()) {
      out[`${prefix}${name}/`] = ''
      Object.assign(out, tree(full, `${prefix}${name}/`))
    } else {
      out[`${prefix}${name}`] = readFileSync(full, 'utf-8')
    }
  }
  return out
}

describe('mirrorFolder', () => {
  it('makes the folder a copy of the other, keeping the folders both have', () => {
    const root = tmp()
    const src = join(root, 'src')
    const dest = join(root, 'dest')
    write(join(src, 'SKILL.md'), 'new')
    write(join(src, 'scripts', 'run.sh'), 'run v2')
    write(join(src, 'scripts', 'deep', 'more.txt'), 'added')
    write(join(src, 'was-a-folder'), 'now a file')
    write(join(src, 'was-a-file', 'inside.txt'), 'now a folder')
    write(join(src, 'node_modules', 'x', 'index.js'), 'skipped')
    write(join(dest, 'SKILL.md'), 'old')
    write(join(dest, 'scripts', 'run.sh'), 'run v1')
    write(join(dest, 'scripts', 'gone.sh'), 'removed')
    write(join(dest, 'old-folder', 'a.txt'), 'removed')
    write(join(dest, 'was-a-folder', 'a.txt'), 'old')
    write(join(dest, 'was-a-file'), 'old')
    write(join(dest, 'node_modules', 'y', 'index.js'), 'not kept')
    const before = { dest: statSync(dest).ino, scripts: statSync(join(dest, 'scripts')).ino }

    // A watcher on the folder stays open while it changes, as Claude Code sync's do
    const watcher = watch(dest, { persistent: false }, () => {})
    try {
      mirrorFolder(src, dest, { skip: new Set(['node_modules']) })
    } finally {
      watcher.close()
    }

    expect(tree(dest)).toEqual({
      'SKILL.md': 'new',
      'scripts/': '',
      'scripts/deep/': '',
      'scripts/deep/more.txt': 'added',
      'scripts/run.sh': 'run v2',
      'was-a-file/': '',
      'was-a-file/inside.txt': 'now a folder',
      'was-a-folder': 'now a file',
    })
    // The same folders, not new ones of the same name (Windows reports no inode number: 0)
    if (before.dest) {
      expect({ dest: statSync(dest).ino, scripts: statSync(join(dest, 'scripts')).ino }).toEqual(before)
    }
  })

  it('makes a missing folder, and its parents', () => {
    const root = tmp()
    write(join(root, 'src', 'a.txt'), 'a')
    mirrorFolder(join(root, 'src'), join(root, 'new', 'dest'))
    expect(tree(join(root, 'new', 'dest'))).toEqual({ 'a.txt': 'a' })
  })

  it.skipIf(WINDOWS)('copies the executable bit, also over an existing file', () => {
    const root = tmp()
    write(join(root, 'src', 'run.sh'), '#!/bin/sh\n')
    chmodSync(join(root, 'src', 'run.sh'), 0o755)
    write(join(root, 'dest', 'run.sh'), 'old')
    chmodSync(join(root, 'dest', 'run.sh'), 0o644)
    mirrorFolder(join(root, 'src'), join(root, 'dest'))
    expect(statSync(join(root, 'dest', 'run.sh')).mode & 0o777).toBe(0o755)
  })

  it.skipIf(WINDOWS)('copies a link as a link, and never writes through a link where the folder should be', () => {
    const root = tmp()
    const src = join(root, 'src')
    write(join(src, 'a.txt'), 'a')
    symlinkSync('a.txt', join(src, 'link.txt'))
    // An earlier copy left `dest` as a link back to `src`: following it would write into `src` itself
    symlinkSync(src, join(root, 'dest'))
    mirrorFolder(src, join(root, 'dest'))
    expect(lstatSync(join(root, 'dest')).isDirectory()).toBe(true)
    expect(lstatSync(join(root, 'dest', 'link.txt')).isSymbolicLink()).toBe(true)
    expect(readlinkSync(join(root, 'dest', 'link.txt'))).toEndWith('a.txt')
    expect(readFileSync(join(root, 'dest', 'link.txt'), 'utf-8')).toBe('a')
    expect(existsSync(join(src, 'a.txt'))).toBe(true)
  })
})
