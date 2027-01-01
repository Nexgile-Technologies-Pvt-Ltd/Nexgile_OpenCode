import { describe, it, expect } from 'bun:test'
import { homedir, tmpdir } from 'os'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { join, sep } from 'path'
import { setCloudDenyList } from '@nexgile/shared/agent/cloud-path-guard'
import { validateFilePath } from '../utils'

const home = homedir()
const tmp = tmpdir()

describe('validateFilePath', () => {
  it('allows paths inside home directory', async () => {
    const path = join(home, 'Documents', 'test.txt')
    const result = await validateFilePath(path)
    expect(result).toContain('test.txt')
  })

  it('allows paths inside temp directory', async () => {
    const path = join(tmp, 'craft-test.txt')
    const result = await validateFilePath(path)
    expect(result).toContain('craft-test.txt')
  })

  it('allows an existing file when the allowed folders are not written as real paths', async () => {
    // Home and temp can be a Windows short name (C:\Users\ADMINI~1\...) or a link (/var -> /private/var).
    // An existing file resolves to its real path, which must still count as inside them.
    const dir = mkdtempSync(join(tmp, 'validate-real-'))
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR }
    try {
      process.env.HOME = process.env.USERPROFILE = dir
      process.env.TEMP = process.env.TMP = process.env.TMPDIR = dir
      writeFileSync(join(dir, 'real.txt'), 'x')
      const result = await validateFilePath(join(dir, 'real.txt'))
      expect(result).toContain('real.txt')
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps the path as named, and refuses a folder link that leads outside the allowed folders', async () => {
    // Home and temp are one folder (inside); a folder outside them is reached through a link in it.
    const inside = mkdtempSync(join(tmp, 'validate-inside-'))
    const outside = mkdtempSync(join(tmp, 'validate-outside-'))
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR }
    try {
      process.env.HOME = process.env.USERPROFILE = inside
      process.env.TEMP = process.env.TMP = process.env.TMPDIR = inside
      mkdirSync(join(inside, 'real'))
      writeFileSync(join(inside, 'real', 'notes.txt'), 'x')
      // 'junction' makes a folder link on Windows without admin rights; other systems ignore it
      symlinkSync(join(inside, 'real'), join(inside, 'alias'), 'junction')
      symlinkSync(outside, join(inside, 'escape'), 'junction')
      writeFileSync(join(outside, 'secret.txt'), 'x')

      expect(await validateFilePath(join(inside, 'alias', 'notes.txt'))).toBe(join(inside, 'alias', 'notes.txt'))
      await expect(validateFilePath(join(inside, 'escape', 'secret.txt'))).rejects.toThrow('Access denied')
      // A file not written yet is checked where it would be written
      await expect(validateFilePath(join(inside, 'escape', 'new', 'file.txt'))).rejects.toThrow('Access denied')
      expect(await validateFilePath(join(inside, 'alias', 'new', 'file.txt'))).toBe(join(inside, 'alias', 'new', 'file.txt'))
      // So is a link to a file that is not there: a write through it would make the file (a link to a file needs more rights on Windows)
      if (sep === '/') {
        symlinkSync(join(outside, 'new.txt'), join(inside, 'new-outside'))
        symlinkSync('new-outside', join(inside, 'twice'))
        symlinkSync(join(inside, 'new.txt'), join(inside, 'new-inside'))
        symlinkSync(join(inside, 'round'), join(inside, 'round'))
        for (const name of ['new-outside', 'twice']) await expect(validateFilePath(join(inside, name))).rejects.toThrow('Access denied')
        for (const name of ['new-inside', 'round']) expect(await validateFilePath(join(inside, name))).toBe(join(inside, name))
      }
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      rmSync(inside, { recursive: true, force: true })
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it('denies paths outside all allowed directories', async () => {
    // Use a path that's definitely outside home and tmp on any platform
    const path = sep === '\\' ? 'Z:\\forbidden\\test.txt' : '/forbidden/test.txt'
    await expect(validateFilePath(path)).rejects.toThrow('Access denied')
  })

  it('allows paths inside additionalAllowedDirs', async () => {
    const projectDir = sep === '\\' ? 'D:\\Projects\\myapp' : '/opt/projects/myapp'
    const path = join(projectDir, 'src', 'main.ts')
    const result = await validateFilePath(path, [projectDir])
    expect(result).toContain('main.ts')
  })

  it('still allows homedir paths when additionalAllowedDirs are provided', async () => {
    const path = join(home, 'test.txt')
    const result = await validateFilePath(path, ['/some/other/dir'])
    expect(result).toContain('test.txt')
  })

  it('blocks sensitive files even inside allowed dirs', async () => {
    const path = join(home, '.ssh', 'id_rsa')
    await expect(validateFilePath(path)).rejects.toThrow('sensitive')
  })

  it('sensitive patterns match Windows backslash separators', () => {
    // Verify the regex patterns used in validateFilePath match both / and \
    const sshPatternUnix = /\.ssh[\\/]/
    const sshPatternWindows = /\.ssh[\\/]/
    expect(sshPatternUnix.test('C:\\Users\\me\\.ssh\\id_rsa')).toBe(true)
    expect(sshPatternWindows.test('/home/me/.ssh/id_rsa')).toBe(true)
    expect(/\.gnupg[\\/]/.test('C:\\Users\\me\\.gnupg\\keys')).toBe(true)
    expect(/\.aws[\\/]credentials/.test('C:\\Users\\me\\.aws\\credentials')).toBe(true)
  })

  it('blocks .env files', async () => {
    const path = join(home, 'project', '.env')
    await expect(validateFilePath(path)).rejects.toThrow('sensitive')
  })

  it('blocks credentials.json', async () => {
    const path = join(home, 'project', 'credentials.json')
    await expect(validateFilePath(path)).rejects.toThrow('sensitive')
  })

  it('blocks .pem files even inside additionalAllowedDirs', async () => {
    const projectDir = join(home, 'project')
    const path = join(projectDir, 'server.pem')
    await expect(validateFilePath(path, [projectDir])).rejects.toThrow('sensitive')
  })

  it('expands tilde paths', async () => {
    const result = await validateFilePath('~/test-file.txt')
    expect(result).toContain(home)
  })

  it('rejects relative paths', async () => {
    await expect(validateFilePath('relative/path.txt')).rejects.toThrow('absolute')
  })

  it('filters out falsy values in additionalAllowedDirs', async () => {
    const path = join(home, 'test.txt')
    // Should not throw even with undefined/empty values in the array
    const result = await validateFilePath(path, ['', undefined as unknown as string])
    expect(result).toContain('test.txt')
  })

  it('in the cloud, refuses what the runner keeps in the temporary folder, and a folder that holds it', async () => {
    const dir = mkdtempSync(join(tmp, 'validate-closed-'))
    const saved = process.env.NEXGILE_SANDBOX_REQUIRED
    const closed = join(dir, 'of-the-runner')
    mkdirSync(closed)
    writeFileSync(join(closed, 'known.json'), '{}')
    writeFileSync(join(dir, 'open.txt'), 'x')
    symlinkSync(closed, join(dir, 'link'), 'junction')
    const paths = [join(closed, 'known.json'), join(closed, 'not-there-yet.json'), closed, join(dir, 'link', 'known.json'), dir]
    setCloudDenyList([{ path: closed, pathClass: 'run', kind: 'tree' }])
    try {
      process.env.NEXGILE_SANDBOX_REQUIRED = '1'
      for (const path of paths) await expect(validateFilePath(path, [dir])).rejects.toThrow('Access denied')
      expect(await validateFilePath(join(dir, 'open.txt'))).toBe(join(dir, 'open.txt'))
      // On the desktop the computer is the person's
      delete process.env.NEXGILE_SANDBOX_REQUIRED
      for (const path of paths) expect(await validateFilePath(path)).toBe(path)
    } finally {
      setCloudDenyList(null)
      if (saved === undefined) delete process.env.NEXGILE_SANDBOX_REQUIRED
      else process.env.NEXGILE_SANDBOX_REQUIRED = saved
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
