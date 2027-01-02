/**
 * What the tab answers when a runner handler asks it for something (WEB-02 step 3 and 4,
 * `../client-capabilities.ts`), with a stand-in client that records the registered handlers.
 */
import { describe, expect, test } from 'bun:test'
import { setupI18n } from '@nexgile/shared/i18n'
import en from '@nexgile/shared/i18n/locales/en.json' with { type: 'json' }
import { formatAttachmentBytes, maxAttachmentBytes } from '@nexgile/shared/protocol'
import { CLOUD_CLIENT_CAPABILITIES } from '@nexgile/shared/protocol/cloud-availability'
import * as serverCapabilities from '../../../../../packages/server-core/src/transport/capabilities'
import {
  acceptFromFilters,
  bytesToBase64,
  CLIENT_CONFIRM_DIALOG,
  CLIENT_OPEN_EXTERNAL,
  CLIENT_OPEN_FILE_DIALOG,
  CLIENT_OPEN_PATH,
  CLIENT_SHOW_IN_FOLDER,
  confirmWithWindow,
  registerClientCapabilities,
  uploadLargeFileMethod,
  WEB_CLIENT_CAPABILITIES,
  type ClientCapabilityDeps,
  type ConfirmDialogSpec,
  type PickedFile,
} from '../client-capabilities'
import { FakePage } from './fakes'

setupI18n()

type Handler = (...args: any[]) => Promise<any>

function file(name: string, content: string | Uint8Array, size?: number): PickedFile {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content
  return { name, size: size ?? bytes.length, lastModified: 1_700_000_000_000, arrayBuffer: async () => bytes.slice().buffer }
}

function setup(overrides: Partial<ClientCapabilityDeps> = {}) {
  const handlers = new Map<string, Handler>()
  const page = new FakePage()
  const logged: string[] = []
  const uploads: Array<[string, { name: string; base64: string; lastModified?: number }]> = []
  const reports: Array<[unknown, { tags: Record<string, string>; extra: Record<string, unknown> }]> = []
  const confirms: string[] = []
  let picked: PickedFile[] | null = null
  const pickCalls: Array<{ multiple: boolean; accept?: string }> = []
  let confirmHandler: ReturnType<ClientCapabilityDeps['confirmHandler']> = undefined as never
  const runnerAsks: Array<[string, unknown]> = []
  const deps: ClientCapabilityDeps = {
    page,
    log: message => logged.push(message),
    files: {
      runnerOpenPath: path => { runnerAsks.push(['open', path]) },
      runnerShowInFolder: path => { runnerAsks.push(['show', path]) },
    },
    confirmHandler: () => confirmHandler,
    windowConfirm: message => {
      confirms.push(message)
      return true
    },
    pickFiles: async options => {
      pickCalls.push(options)
      return picked
    },
    upload: async (workspaceId, upload) => {
      uploads.push([workspaceId, upload])
      return { path: `/work/.nexgile/uploads/u${uploads.length}/${upload.name}` }
    },
    workspaceId: () => 'w1',
    maxMessageBytes: () => 16 * 1024 * 1024,
    report: (error, context) => reports.push([error, context]),
    ...overrides,
  }
  registerClientCapabilities({ handleCapability: (channel, handler) => handlers.set(channel, handler as Handler) }, deps)
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(...args)
  return {
    handlers, page, logged, uploads, reports, confirms, pickCalls, call, runnerAsks,
    pick: (files: PickedFile[] | null) => { picked = files },
    setConfirmHandler: (handler: typeof confirmHandler) => { confirmHandler = handler },
  }
}

describe('the capabilities the tab advertises', () => {
  test('the five names are server-core\'s, and never the embedded browser', () => {
    expect(CLIENT_OPEN_EXTERNAL).toBe(serverCapabilities.CLIENT_OPEN_EXTERNAL)
    expect(CLIENT_OPEN_PATH).toBe(serverCapabilities.CLIENT_OPEN_PATH)
    expect(CLIENT_SHOW_IN_FOLDER).toBe(serverCapabilities.CLIENT_SHOW_IN_FOLDER)
    expect(CLIENT_CONFIRM_DIALOG).toBe(serverCapabilities.CLIENT_CONFIRM_DIALOG)
    expect(CLIENT_OPEN_FILE_DIALOG).toBe(serverCapabilities.CLIENT_OPEN_FILE_DIALOG)
    expect(WEB_CLIENT_CAPABILITIES).not.toContain(serverCapabilities.CLIENT_BROWSER_INVOKE)
    expect([...WEB_CLIENT_CAPABILITIES].sort()).toEqual(serverCapabilities.LOCAL_CLIENT_CAPABILITIES.filter(name => name !== serverCapabilities.CLIENT_BROWSER_INVOKE).sort())
  })

  test('RUN-10 lists each as provided by the web tab', () => {
    for (const name of WEB_CLIENT_CAPABILITIES) expect(CLOUD_CLIENT_CAPABILITIES[name]?.providedBy).toBe('web')
  })

  test('one handler for each', () => {
    const { handlers } = setup()
    expect([...handlers.keys()].sort()).toEqual([...WEB_CLIENT_CAPABILITIES].sort())
  })
})

describe('client:confirmDialog', () => {
  const spec: ConfirmDialogSpec = { type: 'warning', title: 'Delete', message: 'Delete this session?', detail: 'It cannot be undone.', buttons: ['Delete', 'Cancel'], defaultId: 0, cancelId: 1 }

  test('uses the app\'s own dialog once the page registered it, and never window.confirm', async () => {
    const { call, setConfirmHandler, confirms } = setup()
    const seen: ConfirmDialogSpec[] = []
    setConfirmHandler(async received => {
      seen.push(received as ConfirmDialogSpec)
      return { response: 1 }
    })
    expect(await call(CLIENT_CONFIRM_DIALOG, spec)).toEqual({ response: 1 })
    expect(seen).toEqual([spec])
    expect(confirms).toEqual([])
  })

  test('before that, window.confirm with the message and detail: OK is the default button, cancel the cancel one', async () => {
    const { call, confirms } = setup()
    expect(await call(CLIENT_CONFIRM_DIALOG, spec)).toEqual({ response: 0 })
    expect(confirms).toEqual(['Delete this session?\n\nIt cannot be undone.'])
    expect(confirmWithWindow(spec, () => false)).toEqual({ response: 1 })
    expect(confirmWithWindow({ title: 't', message: 'm', buttons: ['Yes', 'No', 'Later'] }, () => false)).toEqual({ response: 2 })
    expect(confirmWithWindow({ title: 't', message: 'm', buttons: undefined as unknown as string[] }, () => false)).toEqual({ response: 0 })
  })
})

describe('client:openExternal', () => {
  test('opens a new tab when the browser allows it', async () => {
    const { call, page } = setup()
    await call(CLIENT_OPEN_EXTERNAL, 'https://example.com/docs')
    expect(page.tried).toEqual(['https://example.com/docs'])
    expect(page.toasts).toEqual([])
  })

  test('a blocked tab becomes a toast whose Open button opens it from the person\'s click', async () => {
    const { call, page } = setup()
    page.popupsBlocked = true
    await call(CLIENT_OPEN_EXTERNAL, 'https://example.com/a')
    expect(page.toasts).toHaveLength(1)
    expect(page.toasts[0]!.message).toBe(en['web.host.openLinkBlocked'])
    expect(page.toasts[0]!.action!.label).toBe(en['web.host.openLink'])
    page.toasts[0]!.action!.onClick()
    expect(page.external).toEqual(['https://example.com/a'])
  })

  test('dangerous links are refused and open nothing', async () => {
    const { call, page } = setup()
    for (const url of ['javascript:alert(1)', 'data:text/html,<b>x</b>', 'file:///etc/passwd']) {
      await expect(call(CLIENT_OPEN_EXTERNAL, url)).rejects.toThrow()
    }
    expect(page.tried).toEqual([])
    expect(page.external).toEqual([])
  })
})

describe('client:openPath and client:showItemInFolder', () => {
  // The notices themselves (path, Copy path, Download, never a download unasked): open-file.test.ts
  test('go to the file opener\'s runner notices (WEB-09), with whatever path the runner sent', async () => {
    const { call, runnerAsks, page } = setup()
    expect(await call(CLIENT_OPEN_PATH, '/work/report.md')).toEqual({})
    expect(await call(CLIENT_SHOW_IN_FOLDER, '/work/out/')).toBeUndefined()
    await call(CLIENT_OPEN_PATH, undefined)
    expect(runnerAsks).toEqual([['open', '/work/report.md'], ['show', '/work/out/'], ['open', undefined]])
    expect(page.toasts).toEqual([])
  })
})

describe('client:openFileDialog', () => {
  test('a folder pick answers cancelled and logs (folders on the runner use the folder browser)', async () => {
    const { call, pickCalls, logged } = setup()
    expect(await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['openDirectory'] })).toEqual({ canceled: true, filePaths: [] })
    expect(pickCalls).toEqual([])
    expect(logged).toHaveLength(1)
  })

  test('picked files are uploaded once each, in order, and the answer is the runner paths', async () => {
    const { call, pick, uploads, pickCalls } = setup()
    pick([file('notes.txt', 'hello'), file('data.csv', 'a,b\n1,2')])
    const answer = await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Text', extensions: ['txt', 'csv'] }] })
    expect(pickCalls).toEqual([{ multiple: true, accept: '.txt,.csv' }])
    expect(uploads.map(([workspace, upload]) => [workspace, upload.name, atob(upload.base64), upload.lastModified])).toEqual([
      ['w1', 'notes.txt', 'hello', 1_700_000_000_000],
      ['w1', 'data.csv', 'a,b\n1,2', 1_700_000_000_000],
    ])
    expect(answer).toEqual({ canceled: false, filePaths: ['/work/.nexgile/uploads/u1/notes.txt', '/work/.nexgile/uploads/u2/data.csv'] })
  })

  test('one file unless multiSelections; no spec at all works', async () => {
    const { call, pick, pickCalls } = setup()
    pick([file('a.txt', 'a')])
    await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['openFile'] })
    await call(CLIENT_OPEN_FILE_DIALOG)
    expect(pickCalls).toEqual([{ multiple: false, accept: undefined }, { multiple: false, accept: undefined }])
  })

  test('closing the chooser, or choosing nothing, answers cancelled and uploads nothing', async () => {
    const { call, pick, uploads } = setup()
    pick(null)
    expect(await call(CLIENT_OPEN_FILE_DIALOG, {})).toEqual({ canceled: true, filePaths: [] })
    pick([])
    expect(await call(CLIENT_OPEN_FILE_DIALOG, {})).toEqual({ canceled: true, filePaths: [] })
    expect(uploads).toEqual([])
  })

  test('without a workspace nothing is asked', async () => {
    const { call, pickCalls } = setup({ workspaceId: () => null })
    expect(await call(CLIENT_OPEN_FILE_DIALOG, {})).toEqual({ canceled: true, filePaths: [] })
    expect(pickCalls).toEqual([])
  })

  test('a file over the limit is refused before anything is read or sent; the others still go', async () => {
    const { call, pick, uploads, page } = setup()
    const limit = maxAttachmentBytes(16 * 1024 * 1024)
    let read = false
    const big: PickedFile = { name: 'video.mov', size: 20 * 1024 * 1024, arrayBuffer: async () => { read = true; return new ArrayBuffer(0) } }
    pick([big, file('ok.txt', 'ok')])
    const answer = await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['multiSelections'] })
    expect(read).toBe(false)
    expect(uploads.map(([, upload]) => upload.name)).toEqual(['ok.txt'])
    expect(answer.filePaths).toHaveLength(1)
    expect(page.toasts).toHaveLength(1)
    expect(page.toasts[0]!.kind).toBe('error')
    expect(page.toasts[0]!.message).toBe(en['web.host.fileTooLarge'].replace('{{name}}', 'video.mov').replace('{{limit}}', formatAttachmentBytes(limit)))
  })

  test('the limit follows the runner\'s handshake (a smaller server limit refuses smaller files)', async () => {
    const { call, pick, uploads } = setup({ maxMessageBytes: () => 1_000_000 })
    pick([file('a.bin', new Uint8Array(800_000))])
    expect(await call(CLIENT_OPEN_FILE_DIALOG, {})).toEqual({ canceled: true, filePaths: [] })
    expect(uploads).toEqual([])
  })

  test('a failed upload says so with the name, reports the code and the size in MB (no name), and the others still go', async () => {
    let n = 0
    const { call, pick, page, reports, logged } = setup({
      upload: async (_workspace, upload) => {
        n += 1
        if (n === 1) throw Object.assign(new Error('ENOSPC: no space left on device'), { code: 'ENOSPC' })
        return { path: `/work/.nexgile/uploads/x/${upload.name}` }
      },
    })
    pick([file('secret-plan.docx', new Uint8Array(2_400_000)), file('b.txt', 'b')])
    const answer = await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['multiSelections'] })
    expect(answer).toEqual({ canceled: false, filePaths: ['/work/.nexgile/uploads/x/b.txt'] })
    expect(page.toasts[0]!.message).toBe(en['web.host.uploadFailed'].replace('{{name}}', 'secret-plan.docx'))
    expect(reports).toHaveLength(1)
    expect(reports[0]![1]).toEqual({ tags: { area: 'files', code: 'ENOSPC' }, extra: { sizeMb: 2 } })
    expect(JSON.stringify(reports[0]![1])).not.toContain('secret-plan')
    expect(logged.some(line => line.includes('secret-plan'))).toBe(false)
  })

  test('every upload failing answers cancelled', async () => {
    const { call, pick } = setup({ upload: async () => { throw new Error('offline') } })
    pick([file('a.txt', 'a')])
    expect(await call(CLIENT_OPEN_FILE_DIALOG, {})).toEqual({ canceled: true, filePaths: [] })
  })
})

describe('client:openFileDialog with large files (WEB-14)', () => {
  const MiB = 1024 * 1024
  /** A browser file of `size` bytes that is never in memory. */
  const largeFile = (name: string, size: number): PickedFile => ({ name, size, type: 'application/octet-stream', arrayBuffer: async () => { throw new Error('a large file is never read whole') }, slice: () => new Blob([]) })

  function withLarge(available = true) {
    const sent: string[] = []
    const large = {
      available: () => available,
      uploadLarge: async (picked: { name: string }, options: { onProgress?: (p: { phase: 'hashing' | 'uploading' | 'importing'; percent?: number }) => void } = {}) => {
        sent.push(picked.name)
        options.onProgress?.({ phase: 'hashing', percent: 0 })
        return { path: `/work/.nexgile/uploads/l${sent.length}/${picked.name}`, sha256: 'f'.repeat(64) }
      },
    }
    return { sent, largeFiles: () => large as unknown as NonNullable<ReturnType<NonNullable<ClientCapabilityDeps['largeFiles']>>> }
  }

  test('over the message limit goes through storage with its notice; within it through the RPC upload as before', async () => {
    const { sent, largeFiles } = withLarge()
    const { call, pick, uploads, page } = setup({ largeFiles })
    pick([file('small.txt', 'hi'), largeFile('dataset.csv', 90 * 1_000_000)])
    const answer = await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['multiSelections'] })
    expect(answer).toEqual({ canceled: false, filePaths: ['/work/.nexgile/uploads/u1/small.txt', '/work/.nexgile/uploads/l1/dataset.csv'] })
    expect(uploads.map(([, upload]) => upload.name)).toEqual(['small.txt'])
    expect(sent).toEqual(['dataset.csv'])
    expect(page.toasts.some(toast => toast.message === 'dataset.csv' && toast.sticky)).toBe(true)
  })

  test('over WORKSPACE_UPLOAD_MAX_BYTES (not a Library pick): web.files.upload.tooLarge with the limit, nothing sent', async () => {
    const { sent, largeFiles } = withLarge()
    const { call, pick, page } = setup({ largeFiles })
    pick([largeFile('disk.img', 1025 * MiB)])
    expect(await call(CLIENT_OPEN_FILE_DIALOG, {})).toEqual({ canceled: true, filePaths: [] })
    expect(sent).toEqual([])
    expect(page.toasts[0]!.message).toBe(en['web.files.upload.tooLarge'].replace('{{name}}', 'disk.img').replace('{{limit}}', '1 GB'))
  })

  test('without the platform (a development runner) a large file is refused as before', async () => {
    const { sent, largeFiles } = withLarge(false)
    const { call, pick, page } = setup({ largeFiles })
    pick([largeFile('dataset.csv', 90 * 1_000_000)])
    expect(await call(CLIENT_OPEN_FILE_DIALOG, {})).toEqual({ canceled: true, filePaths: [] })
    expect(sent).toEqual([])
    expect(page.toasts[0]!.message.startsWith('dataset.csv is larger than')).toBe(true)
    expect(page.toasts[0]!.message).toBe(en['web.host.fileTooLarge'].replace('{{name}}', 'dataset.csv').replace('{{limit}}', formatAttachmentBytes(maxAttachmentBytes(16 * 1024 * 1024))))
  })

  test('uploadLargeFile, for the box of a chat: its path, null with the words for one that is too large, undefined where there is no such way', async () => {
    const of = (available: boolean) => {
      const page = new FakePage()
      return { page, upload: uploadLargeFileMethod({ page, ...withLarge(available) } as unknown as ClientCapabilityDeps) as unknown as (file: PickedFile) => Promise<string | null | undefined> }
    }
    const { page, upload } = of(true)
    expect(await upload(largeFile('shop.log', 40 * MiB))).toBe('/work/.nexgile/uploads/l1/shop.log')
    expect(await upload(largeFile('disk.img', 1025 * MiB))).toBeNull()
    expect(page.toasts.at(-1)!.message).toBe(en['web.files.upload.tooLarge'].replace('{{name}}', 'disk.img').replace('{{limit}}', '1 GB'))
    expect(await of(false).upload(largeFile('shop.log', 40 * MiB))).toBeUndefined()
  })

  test('a Library pick over its limits is refused whole before any byte, with the Library\'s own words', async () => {
    const cases: Array<[PickedFile[], string]> = [
      [[largeFile('huge.bin', 1025 * MiB)], 'huge.bin is larger than 1 GB, the most one file can be.'],
      [Array.from({ length: 101 }, (_, i) => file(`f${i}.txt`, 'x')), 'Pick at most 100 files at a time.'],
      [[largeFile('a.bin', 1024 * MiB), largeFile('b.bin', 1000 * MiB), largeFile('c.bin', 25 * MiB)], 'These files come to more than 2 GB, the most one pick can be.'],
    ]
    for (const [files, words] of cases) {
      const { sent, largeFiles } = withLarge()
      const { call, pick, uploads, page, logged } = setup({ largeFiles })
      pick(files)
      expect(await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['multiSelections'], purpose: 'library' })).toEqual({ canceled: true, filePaths: [] })
      expect(sent).toEqual([])
      expect(uploads).toEqual([])
      expect(page.toasts).toEqual([{ kind: 'error', message: words }])
      expect(logged.some(line => line.includes('A Library pick was refused'))).toBe(true)
    }
  })

  test('a Library pick within its limits uploads as any pick; the limits are not checked for other picks', async () => {
    const { sent, largeFiles } = withLarge()
    const { call, pick } = setup({ largeFiles })
    pick([largeFile('exact.bin', 1024 * MiB), file('note.txt', 'n')])
    const answer = await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['multiSelections'], purpose: 'library' })
    expect(answer.filePaths).toHaveLength(2)
    expect(sent).toEqual(['exact.bin'])

    const other = setup()
    other.pick(Array.from({ length: 101 }, (_, i) => file(`f${i}.txt`, 'x')))
    expect((await other.call(CLIENT_OPEN_FILE_DIALOG, { properties: ['multiSelections'] })).filePaths).toHaveLength(101)
  })

  test('a large upload that did not make it is left out; the others still go', async () => {
    const failing = {
      available: () => true,
      uploadLarge: async () => { throw Object.assign(new Error('full'), { code: 'DISK_FULL' }) },
    }
    const { call, pick, page } = setup({ largeFiles: () => failing as never })
    pick([largeFile('dataset.csv', 90 * 1_000_000), file('ok.txt', 'ok')])
    const answer = await call(CLIENT_OPEN_FILE_DIALOG, { properties: ['multiSelections'] })
    expect(answer).toEqual({ canceled: false, filePaths: ['/work/.nexgile/uploads/u1/ok.txt'] })
    expect(page.toasts.some(toast => toast.kind === 'error' && toast.message === en['web.files.upload.outOfSpace'].replace('{{name}}', 'dataset.csv') && !toast.action)).toBe(true)
  })
})

describe('helpers', () => {
  test('accept from the dialog filters', () => {
    expect(acceptFromFilters(undefined)).toBeUndefined()
    expect(acceptFromFilters([])).toBeUndefined()
    expect(acceptFromFilters([{ name: 'All', extensions: ['*'] }])).toBeUndefined()
    expect(acceptFromFilters([{ name: 'Images', extensions: ['png', 'jpg'] }, { name: 'Any', extensions: ['*'] }])).toBeUndefined()
    expect(acceptFromFilters([{ name: 'Images', extensions: ['png', '.jpg', 'png'] }])).toBe('.png,.jpg')
  })

  test('base64 of bytes, large ones too', () => {
    expect(bytesToBase64(new Uint8Array([]))).toBe('')
    expect(bytesToBase64(new TextEncoder().encode('hello'))).toBe('aGVsbG8=')
    const big = new Uint8Array(300_000).map((_, i) => i % 256)
    expect(Buffer.from(bytesToBase64(big), 'base64').equals(Buffer.from(big))).toBe(true)
  })
})
