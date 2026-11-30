/**
 * FND-05 (#440): what the desktop build copies into dist/resources/ from apps/electron/resources/ and
 * packages/agent-resources/resources/ (scripts/build/resource-copy.ts).
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, posix, win32 } from 'path'
import {
  AGENT_RESOURCES_DIR,
  ELECTRON_RESOURCES_DIR,
  REPO_ROOT,
  RESOURCE_SOURCE_DIRS,
  copyResources,
  holdsOnlyLeftovers,
  planResourceCopy,
  shownFolder,
} from '../build/resource-copy.ts'
import { AGENT_RESOURCE_FOLDERS } from '@nexgile/agent-resources'

/** Kept apart from the folder names so the location guard's grep never matches this file */
const OLD_DIR = 'apps/electron/resources'

let root: string
let electronDir: string
let agentDir: string

function write(path: string, text = 'x'): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'resource-copy-'))
  electronDir = join(root, 'apps', 'electron', 'resources')
  agentDir = join(root, 'packages', 'agent-resources', 'resources')
  mkdirSync(electronDir, { recursive: true })
  mkdirSync(agentDir, { recursive: true })
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('planResourceCopy', () => {
  it('gives one entry per name, desktop folder first, sorted by name within a folder', () => {
    write(join(electronDir, 'tray', 'icon.png'))
    write(join(electronDir, 'bin', 'pdf-tool'))
    write(join(agentDir, 'docs', 'a.md'))
    write(join(agentDir, 'config-defaults.json'), '{}')
    expect(planResourceCopy([electronDir, agentDir], root)).toEqual([
      { from: join(electronDir, 'bin'), to: 'bin' },
      { from: join(electronDir, 'tray'), to: 'tray' },
      { from: join(agentDir, 'config-defaults.json'), to: 'config-defaults.json' },
      { from: join(agentDir, 'docs'), to: 'docs' },
    ])
  })

  it('stops when a folder is in both, naming it and the two source folders', () => {
    write(join(electronDir, 'docs', 'old.md'))
    write(join(agentDir, 'docs', 'new.md'))
    expect(() => planResourceCopy([electronDir, agentDir], root)).toThrow(
      'Resource "docs" exists in both apps/electron/resources and packages/agent-resources/resources',
    )
  })

  it('stops when a file is in both (config-defaults.json)', () => {
    write(join(electronDir, 'config-defaults.json'), '{}')
    write(join(agentDir, 'config-defaults.json'), '{}')
    expect(() => planResourceCopy([electronDir, agentDir], root)).toThrow(
      'Resource "config-defaults.json" exists in both apps/electron/resources and packages/agent-resources/resources',
    )
  })

  it('compares names without case, as macOS and Windows file systems do', () => {
    write(join(electronDir, 'Themes', 'a.json'))
    write(join(agentDir, 'themes', 'a.json'))
    expect(() => planResourceCopy([electronDir, agentDir], root)).toThrow(
      'Resource "themes" exists in both apps/electron/resources and packages/agent-resources/resources',
    )
  })

  it('names a missing source folder', () => {
    rmSync(agentDir, { recursive: true })
    expect(() => planResourceCopy([electronDir, agentDir], root)).toThrow(
      'Resource folder packages/agent-resources/resources does not exist',
    )
  })

  it('refuses a source that is a file, not a folder', () => {
    rmSync(agentDir, { recursive: true })
    writeFileSync(agentDir, 'not a folder')
    expect(() => planResourceCopy([electronDir, agentDir], root)).toThrow(
      'Resource folder packages/agent-resources/resources does not exist',
    )
  })

  it('gives no entries for an empty folder', () => {
    write(join(electronDir, 'tray', 'icon.png'))
    expect(planResourceCopy([electronDir, agentDir], root)).toEqual([{ from: join(electronDir, 'tray'), to: 'tray' }])
    expect(planResourceCopy([agentDir], root)).toEqual([])
  })

  it('names a folder outside the root by its full path', () => {
    const outside = mkdtempSync(join(tmpdir(), 'resource-copy-outside-'))
    try {
      write(join(outside, 'docs', 'a.md'))
      write(join(agentDir, 'docs', 'b.md'))
      expect(() => planResourceCopy([outside, agentDir], root)).toThrow(
        `Resource "docs" exists in both ${outside} and packages/agent-resources/resources`,
      )
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('works with spaces and non-ASCII characters in the path', () => {
    const odd = join(root, 'dir with spaces', 'ü')
    const a = join(odd, 'apps', 'electron', 'resources')
    const b = join(odd, 'packages', 'agent-resources', 'resources')
    write(join(a, 'bin', 'x'))
    write(join(b, 'docs', 'y.md'))
    expect(planResourceCopy([a, b], odd).map(entry => entry.to)).toEqual(['bin', 'docs'])
    write(join(b, 'bin', 'z'))
    expect(() => planResourceCopy([a, b], odd)).toThrow(
      'Resource "bin" exists in both apps/electron/resources and packages/agent-resources/resources',
    )
  })
})

describe('a folder left at the old path', () => {
  it('names a folder holding only Python caches and Finder files, and says to delete it', () => {
    // A checkout where `bun run test:doc-tools` ran before the move: git leaves the ignored caches behind
    write(join(electronDir, 'scripts', '__pycache__', 'pdf_tool.cpython-312.pyc'))
    write(join(electronDir, 'scripts', 'tests', '__pycache__', 'test_pdf_tool_smoke.cpython-312.pyc'))
    write(join(electronDir, 'scripts', '.DS_Store'))
    mkdirSync(join(electronDir, 'scripts', 'empty'), { recursive: true })
    write(join(agentDir, 'scripts', 'pdf_tool.py'))
    expect(() => planResourceCopy([electronDir, agentDir], root)).toThrow(
      'Resource "scripts" exists in both apps/electron/resources and packages/agent-resources/resources. ' +
        `${OLD_DIR}/scripts holds only files git ignores (__pycache__, .pyc, .DS_Store), left behind when its files moved: ` +
        `delete ${OLD_DIR}/scripts and build again`,
    )
  })

  it('gives no such advice when both folders hold real files', () => {
    write(join(electronDir, 'scripts', '__pycache__', 'x.pyc'))
    write(join(electronDir, 'scripts', 'pdf_tool.py'))
    write(join(agentDir, 'scripts', 'pdf_tool.py'))
    let message = ''
    try {
      planResourceCopy([electronDir, agentDir], root)
    } catch (err) {
      message = (err as Error).message
    }
    expect(message).toBe('Resource "scripts" exists in both apps/electron/resources and packages/agent-resources/resources')
  })

  it('counts a file of the same name as real content', () => {
    write(join(electronDir, '.DS_Store'))
    expect(holdsOnlyLeftovers(join(electronDir, '.DS_Store'))).toBe(false)
    expect(holdsOnlyLeftovers(join(electronDir, 'missing'))).toBe(false)
    mkdirSync(join(electronDir, 'empty'))
    expect(holdsOnlyLeftovers(join(electronDir, 'empty'))).toBe(true)
  })
})

describe('shownFolder', () => {
  it('names a folder under the root with forward slashes, on Windows too', () => {
    expect(shownFolder('C:\\work\\repo\\packages\\agent-resources\\resources', 'C:\\work\\repo', win32)).toBe(
      'packages/agent-resources/resources',
    )
    expect(shownFolder('c:\\Work\\Repo\\apps\\electron\\resources', 'C:\\work\\repo', win32)).toBe('apps/electron/resources')
    expect(shownFolder('/repo/apps/electron/resources', '/repo', posix)).toBe('apps/electron/resources')
  })

  it('gives a folder outside the root, on another drive or the root itself as given', () => {
    expect(shownFolder('D:\\other\\resources', 'C:\\work\\repo', win32)).toBe('D:\\other\\resources')
    expect(shownFolder('C:\\work\\elsewhere', 'C:\\work\\repo', win32)).toBe('C:\\work\\elsewhere')
    expect(shownFolder('/repo', '/repo', posix)).toBe('/repo')
    expect(shownFolder('/elsewhere/resources', '/repo', posix)).toBe('/elsewhere/resources')
  })
})

describe('copyResources', () => {
  it('copies every entry of both folders and keeps other entries of the destination', () => {
    write(join(electronDir, 'bin', 'pdf-tool'), 'wrapper')
    write(join(agentDir, 'docs', 'a.md'), 'doc')
    write(join(agentDir, 'config-defaults.json'), '{"a":1}')
    const dest = join(root, 'dist', 'resources')
    write(join(dest, 'axe-core', 'axe.min.js'), 'axe')
    const plan = copyResources(dest, [electronDir, agentDir])
    expect(plan.map(entry => entry.to)).toEqual(['bin', 'config-defaults.json', 'docs'])
    expect(readFileSync(join(dest, 'bin', 'pdf-tool'), 'utf8')).toBe('wrapper')
    expect(readFileSync(join(dest, 'docs', 'a.md'), 'utf8')).toBe('doc')
    expect(readFileSync(join(dest, 'config-defaults.json'), 'utf8')).toBe('{"a":1}')
    expect(readFileSync(join(dest, 'axe-core', 'axe.min.js'), 'utf8')).toBe('axe')
  })

  it('replaces a copied entry rather than merging it, so a removed file does not ship again', () => {
    const dest = join(root, 'dist', 'resources')
    write(join(dest, 'docs', 'removed.md'), 'stale')
    write(join(agentDir, 'docs', 'kept.md'), 'fresh')
    copyResources(dest, [electronDir, agentDir])
    expect(readdirSync(join(dest, 'docs'))).toEqual(['kept.md'])
  })

  it('copies nothing when a name is in both folders', () => {
    write(join(electronDir, 'bin', 'x'))
    write(join(electronDir, 'docs', 'old.md'))
    write(join(agentDir, 'docs', 'new.md'))
    const dest = join(root, 'dist', 'resources')
    expect(() => copyResources(dest, [electronDir, agentDir])).toThrow('Resource "docs" exists in both')
    expect(existsSync(join(dest, 'bin'))).toBe(false)
  })
})

describe('the repository', () => {
  it('copies from apps/electron/resources and packages/agent-resources/resources', () => {
    expect(RESOURCE_SOURCE_DIRS).toEqual([ELECTRON_RESOURCES_DIR, AGENT_RESOURCES_DIR])
    expect(ELECTRON_RESOURCES_DIR).toBe(join(REPO_ROOT, 'apps', 'electron', 'resources'))
    expect(AGENT_RESOURCES_DIR).toBe(join(REPO_ROOT, 'packages', 'agent-resources', 'resources'))
  })

  it('has no name in both folders, and every agent folder is planned from the package', () => {
    const plan = planResourceCopy(RESOURCE_SOURCE_DIRS)
    for (const folder of [...AGENT_RESOURCE_FOLDERS, 'config-defaults.json']) {
      expect(plan.find(entry => entry.to === folder)?.from).toBe(join(AGENT_RESOURCES_DIR, folder))
    }
    for (const folder of ['bin', 'release-notes', 'tray']) {
      expect(plan.find(entry => entry.to === folder)?.from).toBe(join(ELECTRON_RESOURCES_DIR, folder))
    }
  })
})
