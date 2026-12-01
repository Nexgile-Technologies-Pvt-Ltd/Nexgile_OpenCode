import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { HANDLED_CHANNELS, registerFilesHandlers } from './files'
import type { RpcServer } from '../../transport'
import type { HandlerDeps } from '../handler-deps'

// `file:stat` (WEB-09): the size, change time and kind the web host checks before a read, behind
// the same path check as `file:readBinary`.
const handlers = new Map<string, (...args: any[]) => Promise<unknown>>()
registerFilesHandlers({ handle: (channel: string, handler: any) => handlers.set(channel, handler) } as unknown as RpcServer, {} as HandlerDeps)
const stat = (path: unknown) => handlers.get(RPC_CHANNELS.file.STAT)!({}, path)
const readBinary = (path: unknown) => handlers.get(RPC_CHANNELS.file.READ_BINARY)!({}, path)

let root = ''
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'file-stat-'))
})
afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('file:stat', () => {
  test('is handled, and answers a file\'s size, change time and kind', async () => {
    expect(HANDLED_CHANNELS).toContain(RPC_CHANNELS.file.STAT)
    const file = join(root, 'report.zip')
    await writeFile(file, Buffer.alloc(12_345, 7))
    const when = new Date('2026-11-30T10:00:00.250Z')
    await utimes(file, when, when)
    expect(await stat(file)).toEqual({ size: 12_345, mtimeMs: when.getTime(), kind: 'file' })
  })

  test('an empty file is a file of 0 bytes; a folder is a directory of 0 bytes', async () => {
    const empty = join(root, 'empty.txt')
    await writeFile(empty, '')
    expect(await stat(empty)).toMatchObject({ size: 0, kind: 'file' })
    const folder = join(root, 'site')
    await mkdir(folder)
    await writeFile(join(folder, 'index.html'), '<p>hi</p>')
    expect(await stat(folder)).toMatchObject({ size: 0, kind: 'directory' })
  })

  test('a name with spaces, quotes, Unicode, angle brackets and no extension', async () => {
    // Windows refuses " < > in file names
    const names = process.platform === 'win32'
      ? ["my 'notes' (1)", 'résumé 履歴書', '[img src=x onerror=alert(3)].txt', 'Makefile']
      : ['my "notes" (1)', 'résumé 履歴書', '<img src=x onerror=alert(3)>.txt', 'Makefile']
    for (const name of names) {
      const file = join(root, name)
      await writeFile(file, 'abc')
      expect(await stat(file)).toMatchObject({ size: 3, kind: 'file' })
    }
  })

  test('a missing file rejects (the caller shows its error, never a size)', async () => {
    await expect(stat(join(root, 'missing.pdf'))).rejects.toThrow(/ENOENT|no such file/i)
  })

  test('refuses what file:readBinary refuses: outside the allowed folders, relative, NUL, not a string', async () => {
    // /etc is neither the home folder nor the temporary folder (the test's deps name no workspace)
    if (process.platform !== 'win32' && !homedir().startsWith('/etc')) {
      await expect(stat('/etc/hostname')).rejects.toThrow()
      await expect(readBinary('/etc/hostname')).rejects.toThrow()
      await expect(stat(join(root, '..', '..', 'etc', 'hostname'))).rejects.toThrow()
    }
    await expect(stat('relative/file.txt')).rejects.toThrow(/absolute/i)
    await expect(stat(`${root}/bad\0name`)).rejects.toThrow()
    await expect(stat(42)).rejects.toThrow()
  })

  test.skipIf(process.platform === 'win32')('a link out of the allowed folders is refused by where it points', async () => {
    const link = join(root, 'escape')
    await symlink('/etc/hostname', link)
    await expect(stat(link)).rejects.toThrow()
    // A link inside answers for its target
    const target = join(root, 'target.bin')
    await writeFile(target, Buffer.alloc(99))
    const inner = join(root, 'inner-link')
    await symlink(target, inner)
    expect(await stat(inner)).toMatchObject({ size: 99, kind: 'file' })
  })

  test.skipIf(process.platform === 'win32')('a named pipe is "other" with no size, and stat never opens it', async () => {
    const fifo = join(root, 'pipe')
    if (spawnSync('mkfifo', [fifo]).status !== 0) return
    // Opening a FIFO would block until a writer comes; stat answers at once
    expect(await stat(fifo)).toEqual({ size: 0, mtimeMs: expect.any(Number), kind: 'other' })
  })
})
