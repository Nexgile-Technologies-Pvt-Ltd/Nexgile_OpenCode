/**
 * DSK-14 (#441): Settings → App → About → Open-source notices (src/main/notices.ts). The handler takes
 * no argument: whatever a renderer sends, only the app's own licences folder is opened. The wiring
 * through system.ts with Electron's shell is in open-notices-registration.isolated.ts.
 */
import { describe, expect, it } from 'bun:test'
import { join } from 'path'
import { createOpenNoticesHandler, noticesFolder, openNoticesFolder, type NoticesEnv } from '../../notices'

const RESOURCES = join('/opt', 'Nexgile Code', 'resources')
const APP = join('/home', 'dev', 'Nexgile_OpenCode', 'apps', 'electron')

function fakeEnv(patch: Partial<NoticesEnv> = {}): NoticesEnv & { opened: string[]; checked: string[] } {
  const opened: string[] = []
  const checked: string[] = []
  return {
    isPackaged: true,
    resourcesPath: RESOURCES,
    appPath: APP,
    openPath: async path => { opened.push(path); return '' },
    exists: path => { checked.push(path); return true },
    ...patch,
    opened,
    checked,
  }
}

describe('Open-source notices', () => {
  it('opens <resourcesPath>/licenses in the packaged app and apps/electron/dist/licenses in development', async () => {
    const packaged = fakeEnv()
    expect(await openNoticesFolder(packaged)).toBe('')
    expect(packaged.opened).toEqual([join(RESOURCES, 'licenses')])
    const dev = fakeEnv({ isPackaged: false })
    expect(noticesFolder(dev)).toBe(join(APP, 'dist', 'licenses'))
    await openNoticesFolder(dev)
    expect(dev.opened).toEqual([join(APP, 'dist', 'licenses')])
  })

  it('ignores every argument a renderer sends', async () => {
    const env = fakeEnv()
    const handler = createOpenNoticesHandler(async () => env)
    const tries: unknown[][] = [
      ['../../../etc'],
      ['C:\\Windows'],
      ['/etc/passwd'],
      [{ path: '/' }],
      ['file:///etc', 'second', 3],
      [null],
      [],
    ]
    for (const args of tries) expect(await handler(...args)).toBe('')
    expect(env.opened).toEqual(tries.map(() => join(RESOURCES, 'licenses')))
  })

  it('returns the error text when the folder cannot be opened', async () => {
    const refused = fakeEnv({ openPath: async () => 'Failed to open path' })
    expect(await createOpenNoticesHandler(async () => refused)('../x')).toBe('Failed to open path')
    const thrown = fakeEnv({ openPath: async () => { throw new Error('No application is registered for folders') } })
    expect(await openNoticesFolder(thrown)).toBe('No application is registered for folders')
    const odd = fakeEnv({ openPath: async () => { throw 'no file manager' } })
    expect(await openNoticesFolder(odd)).toBe('no file manager')
  })

  it('checks the folder instead of opening a window in end-to-end tests', async () => {
    const present = fakeEnv({ checkOnly: true })
    expect(await openNoticesFolder(present)).toBe('')
    expect(present.opened).toEqual([])
    expect(present.checked).toEqual([join(RESOURCES, 'licenses', 'THIRD_PARTY_LICENSES.txt')])
    const absent = fakeEnv({ checkOnly: true, exists: () => false })
    expect(await openNoticesFolder(absent)).toBe(`${join(RESOURCES, 'licenses')}: THIRD_PARTY_LICENSES.txt not found`)
    expect(absent.opened).toEqual([])
  })

  it('reads the environment when the button is pressed, not when the handler is registered', async () => {
    let reads = 0
    const handler = createOpenNoticesHandler(async () => { reads++; return fakeEnv() })
    expect(reads).toBe(0)
    await handler()
    await handler()
    expect(reads).toBe(2)
  })
})
