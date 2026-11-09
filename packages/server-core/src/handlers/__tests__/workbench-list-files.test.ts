import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { resolveBackendHostTooling } from '@nexgile/shared/agent/backend'
import { listWorkbenchFiles } from '../rpc/workbench'

// The ripgrep the app bundles (node_modules/@vscode/ripgrep), found the way the server finds it.
const { ripgrepPath } = resolveBackendHostTooling({
  hostRuntime: { appRootPath: process.cwd(), resourcesPath: process.cwd(), isPackaged: false },
})

describe('workbench listFiles', () => {
  let root: string

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'kr14-list-files-'))
    mkdirSync(join(root, 'src', 'deep'), { recursive: true })
    mkdirSync(join(root, 'build'))
    mkdirSync(join(root, '.git'))
    mkdirSync(join(root, '.github'))
    writeFileSync(join(root, 'README.md'), '# hi\n')
    writeFileSync(join(root, 'src', 'index.ts'), 'export {}\n')
    writeFileSync(join(root, 'src', 'deep', 'util.ts'), 'export {}\n')
    writeFileSync(join(root, 'build', 'out.js'), '')
    writeFileSync(join(root, 'debug.log'), '')
    writeFileSync(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    writeFileSync(join(root, '.github', 'ci.yml'), '')
    // `.git` makes the folder a repository, so ripgrep applies its .gitignore
    writeFileSync(join(root, '.gitignore'), 'build/\n*.log\n')
  })

  afterAll(() => {
    rmSync(root, { recursive: true, force: true })
  })

  it('lists files relative to the folder, sorted, leaving out ignored files and .git', async () => {
    expect(ripgrepPath).toBeTruthy()
    // The real path: on macOS the temp folder is behind a symlink (/var -> /private/var)
    const result = await listWorkbenchFiles(root, [realpathSync(root)], { rgPath: ripgrepPath })
    expect(result.root).toBe(root)
    expect(result.truncated).toBe(false)
    expect(result.files).toEqual(['.github/ci.yml', '.gitignore', 'README.md', 'src/deep/util.ts', 'src/index.ts'])
  })

  it('stops at the cap and says the list is truncated', async () => {
    const big = mkdtempSync(join(tmpdir(), 'kr14-list-cap-'))
    try {
      for (let i = 0; i < 60; i++) writeFileSync(join(big, `file-${i}.txt`), '')
      const allowed = [realpathSync(big)]
      const capped = await listWorkbenchFiles(big, allowed, { rgPath: ripgrepPath, limit: 25 })
      expect(capped.files).toHaveLength(25)
      expect(capped.truncated).toBe(true)
      const all = await listWorkbenchFiles(big, allowed, { rgPath: ripgrepPath, limit: 60 })
      expect(all.files).toHaveLength(60)
      expect(all.truncated).toBe(false)
    } finally {
      rmSync(big, { recursive: true, force: true })
    }
  })

  it('refuses folders outside the allowed ones, relative paths and files', async () => {
    const outside = process.platform === 'win32' ? 'C:\\Windows' : '/etc'
    await expect(listWorkbenchFiles(outside, [], { rgPath: ripgrepPath })).rejects.toThrow(/outside allowed directories/)
    await expect(listWorkbenchFiles('src', [], { rgPath: ripgrepPath })).rejects.toThrow(/absolute/)
    await expect(listWorkbenchFiles(join(root, '..', '..', '..', '..', '..', '..', '..', '..', 'etc'), [], { rgPath: ripgrepPath })).rejects.toThrow(/outside allowed directories/)
    await expect(listWorkbenchFiles(join(root, 'README.md'), [realpathSync(root)], { rgPath: ripgrepPath })).rejects.toThrow(/Not a folder/)
  })

  it('fails clearly when ripgrep is missing', async () => {
    await expect(listWorkbenchFiles(root, [realpathSync(root)], { rgPath: undefined })).rejects.toThrow(/ripgrep was not found/)
  })
})
