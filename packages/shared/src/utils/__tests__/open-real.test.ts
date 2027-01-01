import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openReal } from '../open-real.ts'

let folder = ''
beforeAll(() => {
  folder = realpathSync.native(mkdtempSync(join(tmpdir(), 'open-real-')))
  mkdirSync(join(folder, 'work'))
  mkdirSync(join(folder, 'hidden'))
  writeFileSync(join(folder, 'work/app.apk'), 'the app')
  writeFileSync(join(folder, 'hidden/app.apk'), 'not for the agent')
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))

const textOf = async (path: string): Promise<string | null> => {
  const file = await openReal(join(folder, path))
  if (!file) return null
  const text = await file.readFile('utf8')
  await file.close()
  return text
}

describe('a file that was judged by its real path', () => {
  it('is opened; one that is gone and a folder are not', async () => {
    expect(await textOf('work/app.apk')).toBe('the app')
    expect(await textOf('work/gone.apk')).toBeNull()
    expect(await textOf('work')).toBeNull()
  })

  it('is another one once a link stands in its place, or in that of a folder on the way', async () => {
    symlinkSync(join(folder, 'hidden/app.apk'), join(folder, 'work/link.apk'))
    expect(await textOf('work/link.apk')).toBeNull()
    renameSync(join(folder, 'work'), join(folder, 'before'))
    symlinkSync(join(folder, 'hidden'), join(folder, 'work'))
    expect(await textOf('work/app.apk')).toBeNull()
    expect(await textOf('before/app.apk')).toBe('the app')
  })

  it.skipIf(process.platform === 'win32')('a pipe in its place holds nobody up', async () => {
    Bun.spawnSync(['mkfifo', join(folder, 'pipe.apk')])
    expect(await textOf('pipe.apk')).toBeNull()
  }, 2_000)
})
