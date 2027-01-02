/**
 * WEB-09 step 4 against a fake runner client: `openFile` downloads a runner file one read carries,
 * `showInFolder` shows its path with Copy path and Download, and the runner's own
 * `client:openPath` / `client:showItemInFolder` show the same notice and never download unasked.
 */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { formatAttachmentBytes, maxAttachmentBytes, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { CLIENT_OPEN_PATH, CLIENT_SHOW_IN_FOLDER } from '../client-capabilities'
import { fileNameOf } from '../files/open-file'
import { METHOD_DISPOSITIONS } from '../method-dispositions'
import { setupHost } from './fakes'

setupI18n()

const LIMIT = maxAttachmentBytes(16 * 1024 * 1024)
const t = (key: keyof typeof en, values: Record<string, string> = {}) => Object.entries(values).reduce((text, [name, value]) => text.replace(`{{${name}}}`, value), en[key] as string)

interface RunnerFile { size?: number; kind?: 'file' | 'directory' | 'other'; bytes?: Uint8Array }

function setup(files: Record<string, RunnerFile> = {}, deps: NonNullable<Parameters<typeof setupHost>[0]>['deps'] = {}) {
  const downloads: Array<{ name: string; bytes: Uint8Array }> = []
  const crumbs: unknown[] = []
  const host = setupHost({
    deps: {
      download: (bytes, name) => { downloads.push({ name, bytes }) },
      crash: { enabled: true, consentChanged: () => {}, captureException: () => {}, addBreadcrumb: crumb => { crumbs.push(crumb) } },
      ...deps,
    },
  })
  host.client.state = { ...host.client.state, maxMessageBytes: 16 * 1024 * 1024 }
  const missing = (path: string) => Object.assign(new Error(`Failed to stat: ENOENT ${path}`), { code: 'HANDLER_ERROR' })
  host.client.answers.set(RPC_CHANNELS.file.STAT, (path: string) => {
    const found = files[path]
    if (!found) return Promise.reject(missing(path))
    const kind = found.kind ?? 'file'
    return { size: kind === 'file' ? found.size ?? found.bytes?.length ?? 0 : 0, mtimeMs: 1, kind }
  })
  host.client.answers.set(RPC_CHANNELS.file.READ_BINARY, (path: string) => files[path]?.bytes ?? Promise.reject(missing(path)))
  const asked = () => host.client.invoked.map(([channel]) => channel).filter(channel => channel.startsWith('file:') || channel.startsWith('shell:'))
  const capability = (channel: string, ...args: unknown[]) => host.client.capabilities.get(channel)!(...args)
  return { ...host, downloads, crumbs, asked, capability }
}

const ZIP = Uint8Array.from({ length: 4096 }, (_, i) => (i * 31) & 0xff)

describe('openFile', () => {
  test('is the web host\'s own method now, as is showInFolder', () => {
    expect(METHOD_DISPOSITIONS.openFile).toEqual({ kind: 'browser' })
    expect(METHOD_DISPOSITIONS.showInFolder).toEqual({ kind: 'browser' })
  })

  test('a file one read carries is downloaded under its own name, with its bytes, and never asks the runner to open it', async () => {
    const { api, downloads, asked, page } = setup({ '/work/out/report.zip': { bytes: ZIP } })
    await api.openFile('/work/out/report.zip')
    expect(downloads).toHaveLength(1)
    expect(downloads[0]!.name).toBe('report.zip')
    expect(downloads[0]!.bytes).toEqual(ZIP)
    expect(asked()).toEqual(['file:stat', 'file:readBinary'])
    expect(asked()).not.toContain(RPC_CHANNELS.shell.OPEN_FILE)
    expect(page.toasts).toEqual([])
  })

  test('names: the last part of a POSIX or Windows path, markup kept as text, an empty file', async () => {
    expect(fileNameOf('C:\\Users\\a\\notes.md')).toBe('notes.md')
    expect(fileNameOf('/work/dir/')).toBe('dir')
    expect(fileNameOf('')).toBe('download')
    const name = '<img src=x onerror=alert(3)>.txt'
    const { api, downloads } = setup({ [`/work/${name}`]: { bytes: new Uint8Array([104, 105]) }, '/work/empty.log': { bytes: new Uint8Array() } })
    await api.openFile(`/work/${name}`)
    await api.openFile('/work/empty.log')
    expect(downloads.map(d => [d.name, d.bytes.length])).toEqual([[name, 2], ['empty.log', 0]])
  })

  test('over the limit: no read, a notice with the size and the limit and Copy path, a breadcrumb', async () => {
    const { api, downloads, asked, page, crumbs } = setup({ '/work/big.pdf': { size: 20_000_000 } })
    await api.openFile('/work/big.pdf')
    expect(downloads).toEqual([])
    expect(asked()).toEqual(['file:stat'])
    expect(page.toasts).toHaveLength(1)
    expect(page.toasts[0]).toMatchObject({ kind: 'error', message: t('web.files.tooLargeToDownload', { limit: formatAttachmentBytes(LIMIT) }), description: `/work/big.pdf (${formatAttachmentBytes(20_000_000)})` })
    expect(page.toasts[0]!.message).toBe('Files over 11.7 MB cannot be downloaded from the browser yet.')
    page.toasts[0]!.action!.onClick()
    expect(page.written).toEqual(['/work/big.pdf'])
    expect(crumbs).toEqual([{ category: 'files', message: 'file_too_large', data: { area: 'files', kind: 'download', sizeMb: 20 } }])
  })

  test('over the limit with WEB-14\'s large download: that one is used', async () => {
    const large: string[] = []
    const { api, page } = setup({ '/work/big.pdf': { size: 20_000_000 } }, { largeFileDownload: () => async path => { large.push(path) } })
    await api.openFile('/work/big.pdf')
    expect(large).toEqual(['/work/big.pdf'])
    expect(page.toasts).toEqual([])
  })

  test('a folder: a notice with Copy path, nothing read', async () => {
    const { api, downloads, page, asked } = setup({ '/work/site': { kind: 'directory' } })
    await api.openFile('/work/site')
    expect(downloads).toEqual([])
    expect(asked()).toEqual(['file:stat'])
    expect(page.toasts[0]).toMatchObject({ message: en['web.files.folderNotice'], description: '/work/site' })
    expect(page.toasts[0]!.secondaryAction).toBeUndefined()
  })

  test('a folder while it can be taken as one .zip file: nothing by itself, the notice offers it and stays', async () => {
    const taken: string[] = []
    const { api, downloads, page } = setup({ '/work/site': { kind: 'directory' } }, { folderDownload: () => async path => { taken.push(path) } })
    for (const ask of [api.openFile, api.showInFolder, api.downloadFolder!]) {
      const before = page.toasts.length
      await ask('/work/site')
      const [toast] = page.toasts.slice(before)
      if (ask !== api.downloadFolder) {
        expect(toast).toMatchObject({ message: en['web.files.folder.here'], description: '/work/site', sticky: true, action: { label: en['web.files.copyPath'] }, secondaryAction: { label: en['web.files.folder.download'] } })
        expect(taken).toEqual([])
        toast!.secondaryAction!.onClick()
      }
      expect(taken.splice(0)).toEqual(['/work/site'])
    }
    expect(downloads).toEqual([])
  })

  test('a refused or missing path rejects with the runner\'s error (the app shows it) and downloads nothing', async () => {
    const { api, downloads } = setup()
    await expect(api.openFile('/etc/passwd')).rejects.toThrow('ENOENT')
    expect(downloads).toEqual([])
  })

  test('a read that fails mid-way saves nothing and offers Retry, which downloads the whole file', async () => {
    const { api, client, downloads, page } = setup({ '/work/out/report.zip': { bytes: ZIP } })
    let fail = true
    client.answers.set(RPC_CHANNELS.file.READ_BINARY, () => (fail ? Promise.reject(new Error('Connection lost')) : ZIP))
    await api.openFile('/work/out/report.zip')
    expect(downloads).toEqual([])
    expect(page.toasts).toHaveLength(1)
    expect(page.toasts[0]).toMatchObject({ kind: 'error', message: t('web.files.downloadFailed', { name: 'report.zip' }), description: t('workbench.fileError.connection') })
    expect(page.toasts[0]!.action!.label).toBe(en['web.files.retry'])
    // It waits for the person: Retry is for when the connection is back
    expect(page.toasts[0]!.sticky).toBe(true)
    fail = false
    page.toasts[0]!.action!.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(downloads).toHaveLength(1)
    expect(downloads[0]!.bytes).toEqual(ZIP)
  })

  test('a Retry that fails before the read (still not connected) shows the notice again, with Retry', async () => {
    const { api, client, downloads, page } = setup({ '/work/out/report.zip': { bytes: ZIP } })
    let connected = false
    client.answers.set(RPC_CHANNELS.file.READ_BINARY, () => Promise.reject(new Error('Connection lost')))
    await api.openFile('/work/out/report.zip')
    client.answers.set(RPC_CHANNELS.file.STAT, () => (connected ? { size: ZIP.length, mtimeMs: 1, kind: 'file' } : Promise.reject(new Error('Not connected (channel: file:stat)'))))
    client.answers.set(RPC_CHANNELS.file.READ_BINARY, () => ZIP)
    page.toasts[0]!.action!.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(downloads).toEqual([])
    expect(page.toasts).toHaveLength(2)
    expect(page.toasts[1]).toMatchObject({ kind: 'error', message: t('web.files.downloadFailed', { name: 'report.zip' }), description: t('workbench.fileError.connection') })
    connected = true
    page.toasts[1]!.action!.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(downloads.map(d => d.name)).toEqual(['report.zip'])
    expect(page.toasts).toHaveLength(2)
  })

  test('Download in the Show in folder notice: a failure shows the failed notice with Retry', async () => {
    const { api, client, downloads, page } = setup({ '/work/out/report.zip': { bytes: ZIP } })
    await api.showInFolder('/work/out/report.zip')
    client.answers.set(RPC_CHANNELS.file.STAT, () => Promise.reject(new Error('Not connected (channel: file:stat)')))
    page.toasts[0]!.secondaryAction!.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(downloads).toEqual([])
    expect(page.toasts[1]).toMatchObject({ kind: 'error', message: t('web.files.downloadFailed', { name: 'report.zip' }) })
    expect(page.toasts[1]!.action!.label).toBe(en['web.files.retry'])
  })

  test('two opens at once give two whole downloads', async () => {
    const other = Uint8Array.from({ length: 100 }, () => 9)
    const { api, downloads } = setup({ '/work/a.zip': { bytes: ZIP }, '/work/b.bin': { bytes: other } })
    await Promise.all([api.openFile('/work/a.zip'), api.openFile('/work/b.bin')])
    expect(downloads.map(d => [d.name, d.bytes.length]).sort()).toEqual([['a.zip', ZIP.length], ['b.bin', 100]])
  })
})

describe('showInFolder', () => {
  test('the path with Copy path and Download; Download is the same download as Open', async () => {
    const { api, page, downloads } = setup({ '/work/out/report.zip': { bytes: ZIP } })
    await api.showInFolder('/work/out/report.zip')
    expect(downloads).toEqual([])
    expect(page.toasts[0]).toMatchObject({ message: en['web.files.showInFolder'], description: '/work/out/report.zip' })
    expect(page.toasts[0]!.action!.label).toBe(en['web.files.copyPath'])
    // Copying the path leaves the notice open, so Download is still there
    expect(page.toasts[0]!.action!.keepOpen).toBe(true)
    expect(page.toasts[0]!.sticky).toBe(true)
    expect(page.toasts[0]!.secondaryAction!.label).toBe(en['web.files.download'])
    page.toasts[0]!.action!.onClick()
    expect(page.written).toEqual(['/work/out/report.zip'])
    page.toasts[0]!.secondaryAction!.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(downloads.map(d => d.name)).toEqual(['report.zip'])
  })

  test('a folder: Copy path only; a path the runner refuses still shows (Download then says why)', async () => {
    const { api, page } = setup({ '/work/site': { kind: 'directory' } })
    await api.showInFolder('/work/site')
    expect(page.toasts[0]).toMatchObject({ message: en['web.files.folderNotice'] })
    await api.showInFolder('/work/missing.txt')
    expect(page.toasts[1]).toMatchObject({ message: en['web.files.showInFolder'], description: '/work/missing.txt' })
  })
})

describe('the runner\'s client:openPath and client:showItemInFolder', () => {
  test('a notice naming the file; nothing is downloaded until the person clicks Download', async () => {
    const { capability, page, downloads } = setup({ '/work/skills/review/SKILL.md': { bytes: new TextEncoder().encode('# Review') } })
    expect(await capability(CLIENT_OPEN_PATH, '/work/skills/review/SKILL.md')).toEqual({})
    expect(downloads).toEqual([])
    expect(page.toasts[0]).toMatchObject({ message: t('web.files.runnerOpen', { name: 'SKILL.md' }), description: '/work/skills/review/SKILL.md' })
    page.toasts[0]!.secondaryAction!.onClick()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(downloads.map(d => d.name)).toEqual(['SKILL.md'])

    await capability(CLIENT_SHOW_IN_FOLDER, '/work/out/')
    expect(page.toasts[1]).toMatchObject({ message: en['web.files.showInFolder'], description: '/work/out/' })
  })

  test('no path, or not a string: a notice without buttons', async () => {
    const { capability, page } = setup()
    await capability(CLIENT_OPEN_PATH, undefined)
    await capability(CLIENT_SHOW_IN_FOLDER, { path: '/x' })
    expect(page.toasts.map(toast => [toast.action, toast.secondaryAction])).toEqual([[undefined, undefined], [undefined, undefined]])
  })
})
