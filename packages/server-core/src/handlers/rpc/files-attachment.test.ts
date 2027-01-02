/** `file:storeAttachment`: what somebody gives, what a model and the chat are shown of it, and the preview are files of their own. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { StoredAttachment } from '@nexgile/core/types'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '../../transport'
import type { HandlerDeps } from '../handler-deps'
import { createHeadlessPlatform } from '../../runtime/platform-headless'
import { imageInfo } from '@nexgile/file-readers/image-info'
import { fax } from '../../../../file-readers/src/testing/fax-file'
import sharp from 'sharp'
import { setImageProcessor } from '../../services/image-utils'
import { registerFilesHandlers } from './files'

it('a picture called "thumb.png" is not overwritten by its own preview', async () => {
  const root = mkdtempSync(join(tmpdir(), 'attachment-ws-'))
  // addWorkspace writes config.json: only into the run's throwaway config dir (test preload)
  if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
  try {
    const workspace = addWorkspace({ name: `Attachment ${Date.now()}`, rootPath: root })
    const handlers = new Map<string, (...args: any[]) => any>()
    const deps = {
      platform: {
        logger: { info() {}, warn() {}, error() {}, debug() {} },
        imageProcessor: { getMetadata: async () => ({ width: 640, height: 480 }), process: async () => Buffer.from('PREVIEW') },
      },
    } as unknown as HandlerDeps
    registerFilesHandlers({ handle: (channel: string, handler: any) => { handlers.set(channel, handler) } } as unknown as RpcServer, deps)
    const picture = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('THE PICTURE')])
    const stored = await handlers.get(RPC_CHANNELS.file.STORE_ATTACHMENT)!({ workspaceId: workspace.id }, '261224-silver-trail', {
      type: 'image', path: 'thumb.png', name: 'thumb.png', mimeType: 'image/png', size: picture.length, base64: picture.toString('base64'),
    })
    expect(stored.thumbnailPath).not.toBe(stored.storedPath)
    expect(readFileSync(stored.storedPath).equals(picture)).toBe(true)
    expect(readFileSync(stored.thumbnailPath, 'utf8')).toBe('PREVIEW')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('pictures of every kind (#2305)', () => {
  let root: string
  /** Where the workspace has its own files. */
  let home: string
  let named: (path: string, type: string) => Promise<StoredAttachment>
  let readAgain: (path: string) => Promise<unknown>
  let store: (name: string, mimeType: string, bytes: Uint8Array, type?: string) => Promise<StoredAttachment>
  const dots = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#c02020' } })
  const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="12"><rect width="24" height="12" fill="#2040c0"/></svg>')
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'pictures-ws-'))
    if (!loadStoredConfig()) saveConfig({ workspaces: [], activeWorkspaceId: null, activeSessionId: null } as never)
    const workspace = addWorkspace({ name: `Pictures ${Date.now()}`, rootPath: root })
    home = workspace.rootPath
    const handlers = new Map<string, (...args: any[]) => any>()
    const { imageProcessor } = createHeadlessPlatform()
    setImageProcessor(imageProcessor)
    const logger = { info() {}, warn() {}, error() {}, debug() {} }
    registerFilesHandlers({ handle: (channel: string, handler: any) => { handlers.set(channel, handler) } } as unknown as RpcServer, { platform: { logger, imageProcessor } } as unknown as HandlerDeps)
    store = (name, mimeType, bytes, type = 'image') => handlers.get(RPC_CHANNELS.file.STORE_ATTACHMENT)!({ workspaceId: workspace.id }, '270102-red-board', { type, path: name, name, mimeType, size: bytes.length, base64: Buffer.from(bytes).toString('base64') })
    named = (path, type) => handlers.get(RPC_CHANNELS.file.STORE_ATTACHMENT)!({ workspaceId: workspace.id }, '270102-red-board', { type, path, name: basename(path), mimeType: '', size: 1 })
    readAgain = path => handlers.get(RPC_CHANNELS.file.READ_USER_ATTACHMENT)!({ workspaceId: workspace.id }, path)
  })
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('a drawing is shown large enough to see it, and the agent finds the drawing itself', async () => {
    const stored = await store('logo.svg', 'image/svg+xml', SVG)
    expect(stored).toMatchObject({ type: 'image', name: 'logo.svg', mimeType: 'image/png', holdsContent: true })
    expect(stored.storedPath).toEndWith('_logo.png')
    expect(imageInfo(readFileSync(stored.storedPath))).toEqual({ contentType: 'image/png', width: 1024, height: 512 })
    expect(stored.originalPath).toEndWith('_original_logo.svg')
    expect(readFileSync(stored.originalPath!).equals(SVG)).toBe(true)
    expect(stored.thumbnailBase64).toBeString()
  })

  it('a file that was uploaded in parts stays where it lies, and only its text and its picture are made from it', async () => {
    const uploads = join(home, '.nexgile/uploads/u1')
    mkdirSync(uploads, { recursive: true })
    const uploaded = (name: string, bytes: Uint8Array | string) => {
      writeFileSync(join(uploads, name), bytes)
      return realpathSync(join(uploads, name))
    }
    const log = uploaded('shop.log', 'line\n'.repeat(1000))
    expect(await named(log, 'text')).toMatchObject({ type: 'text', name: 'shop.log', storedPath: log, size: 5000, originalPath: undefined, markdownPath: undefined })
    const scan = uploaded('scan.tif', fax(2))
    const picture = await named(scan, 'image')
    expect(picture).toMatchObject({ type: 'image', mimeType: 'image/png', originalPath: scan })
    expect([dirname(picture.storedPath) === uploads, picture.inside!.length]).toEqual([false, 1])
    expect(readFileSync(scan).equals(fax(2))).toBe(true)
    const mail = await named(uploaded('hello.eml', 'Subject: Hello\r\n\r\nAre you there?'), 'unknown')
    expect(readFileSync(mail.markdownPath!, 'utf8')).toContain('Are you there?')
    // a draft with it names it again, without its bytes
    expect(await readAgain(log)).toEqual({ type: 'text', path: log, name: 'shop.log', mimeType: 'text/plain', size: 5000 })
  })

  it('no other file of the machine comes into a chat by its path', async () => {
    const secret = join(home, 'secret.txt')
    writeFileSync(secret, 'mine')
    mkdirSync(join(home, '.nexgile/uploads/u2'), { recursive: true })
    const link = join(home, '.nexgile/uploads/u2/link.txt')
    symlinkSync(secret, link)
    for (const path of [secret, link, join(home, '.nexgile/uploads'), `${home}/.nexgile/uploads/../../secret.txt`, 'secret.txt']) await expect(named(path, 'text')).rejects.toThrow('Attachment has no content')
  })

  it('an email becomes text beside which the files lie that came with it', async () => {
    const mail = Buffer.from(['From: rosa@hill.test', 'To: ben@lake.test', 'Subject: Prices', 'MIME-Version: 1.0', 'Content-Type: multipart/mixed; boundary=b', '', '--b', 'Content-Type: text/plain', '', 'Here they are', '--b', 'Content-Disposition: attachment; filename="../prices.csv"', '', 'a;b', '--b--', ''].join('\r\n'))
    const stored = await store('order.eml', 'message/rfc822', mail, 'unknown')
    expect(readFileSync(stored.storedPath).equals(mail)).toBe(true)
    expect(readFileSync(stored.markdownPath!, 'utf8')).toContain('Here they are')
    expect(stored.inside).toHaveLength(1)
    expect(dirname(stored.inside![0]!)).toBe(dirname(stored.storedPath))
    expect(readFileSync(stored.inside![0]!, 'utf8').trim()).toBe('a;b')
  })

  it('a file of LibreOffice that is broken goes to the agent as it is', async () => {
    const stored = await store('notes.odt', 'application/vnd.oasis.opendocument.text', Buffer.from('not really'), 'unknown')
    expect([stored.type, stored.markdownPath, readFileSync(stored.storedPath, 'utf8')]).toEqual(['unknown', undefined, 'not really'])
  })

  it('a name as long as a folder takes it, in letters of three bytes, keeps its ending', async () => {
    const stored = await store(`${'价'.repeat(80)}.svg`, 'image/svg+xml', SVG)
    expect([stored.storedPath.endsWith('价.png'), stored.originalPath!.endsWith('价.svg')]).toEqual([true, true])
    expect(existsSync(stored.originalPath!)).toBe(true)
  })

  it.each([
    ['board.avif', 'image/avif', () => dots(40, 30).avif().toBuffer()],
    ['scan.tiff', 'image/tiff', () => dots(40, 30).tiff().toBuffer()],
    ['board.bmp', 'image/bmp', async () => bitmap(40, 30)],
    ['page.ico', 'image/x-icon', async () => icon(40, 30)],
  ])('%s becomes a PNG that a model takes, beside the file as it was given', async (name, mimeType, make) => {
    const given = await make()
    const stored = await store(name, mimeType, given)
    expect(stored).toMatchObject({ type: 'image', mimeType: 'image/png', wasResized: false })
    expect(imageInfo(readFileSync(stored.storedPath))).toEqual({ contentType: 'image/png', width: 40, height: 30 })
    expect(readFileSync(stored.originalPath!).equals(Buffer.from(given))).toBe(true)
    expect(Buffer.from(stored.resizedBase64!, 'base64').equals(readFileSync(stored.storedPath))).toBe(true)
    const { data } = await sharp(stored.storedPath).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect([...data.subarray(0, 3)].every((value, i) => Math.abs(value - [0xc0, 0x20, 0x20][i]!) < 12)).toBe(true)
  })

  it('a scan of three pages is not one page: the others lie beside it', async () => {
    const stored = await store('fax.tif', 'image/tiff', fax(3))
    expect(stored.inside!.map((path) => path.replace(/^.*_/, ''))).toEqual(['fax-page-2.png', 'fax-page-3.png'])
    expect(stored.inside!.map((path) => imageInfo(readFileSync(path))!.contentType)).toEqual(['image/png', 'image/png'])
  })

  it('a photo that is made smaller keeps its name, and is there in full as well', async () => {
    const given = await dots(4000, 3000).jpeg().toBuffer()
    const stored = await store('board.jpg', 'image/jpeg', given)
    expect(stored).toMatchObject({ mimeType: 'image/jpeg', wasResized: true, originalSize: given.length })
    expect(stored.storedPath).toEndWith('_board.jpg')
    expect(imageInfo(readFileSync(stored.storedPath))).toMatchObject({ width: 1568, height: 1176 })
    expect(imageInfo(readFileSync(stored.originalPath!))).toMatchObject({ width: 4000, height: 3000 })
  })

  it('what is shown is what its type says, also when the name says something else, or when it became another kind', async () => {
    const png = await dots(20, 20).png().toBuffer()
    const named = await store('board.jpg', 'image/jpeg', png)
    expect(named).toMatchObject({ mimeType: 'image/png', originalPath: undefined })
    expect(readFileSync(named.storedPath).equals(png)).toBe(true)
    const wide = await store('wide.webp', 'image/webp', await dots(3000, 100).webp().toBuffer())
    expect(wide.mimeType).toBe('image/png')
    expect(wide.storedPath).toEndWith('_wide.png')
  })

  it('one that nothing here can show goes as a file, a damaged one not at all', async () => {
    const stored = await store('app.icns', 'image/x-icns', Buffer.from('icns and whatever macOS writes there'))
    expect(stored).toMatchObject({ type: 'unknown', mimeType: 'application/octet-stream', originalPath: undefined })
    expect(stored.storedPath).toEndWith('_app.icns')
    const there = readdirSync(dirname(stored.storedPath))
    await expect(store('board.png', 'image/png', Buffer.from('no picture at all'))).rejects.toThrow('it is damaged, or not the kind of file its name says')
    expect(readdirSync(dirname(stored.storedPath))).toEqual(there)
  })

  it('a file that is no picture stays as it is', async () => {
    const stored = await store('notes.txt', 'text/plain', Buffer.from('a text'), 'text')
    expect(stored).toMatchObject({ type: 'text', originalPath: undefined, inside: undefined })
    expect(existsSync(stored.storedPath)).toBe(true)
  })
})

/** A picture of one colour as Windows writes it, without its first 14 bytes. */
function bitmapBody(width: number, height: number, tall = height, bits: 24 | 32 = 24): Buffer {
  const line = ((width * bits + 31) >> 5) * 4
  const out = Buffer.alloc(40 + line * height)
  out.writeUInt32LE(40, 0)
  out.writeInt32LE(width, 4)
  out.writeInt32LE(tall, 8)
  out.writeUInt16LE(1, 12)
  out.writeUInt16LE(bits, 14)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out.set(bits === 32 ? [0x20, 0x20, 0xc0, 0xff] : [0x20, 0x20, 0xc0], 40 + y * line + (x * bits) / 8)
  return out
}
function bitmap(width: number, height: number): Buffer {
  const head = Buffer.alloc(14)
  head.write('BM')
  head.writeUInt32LE(54, 10)
  return Buffer.concat([head, bitmapBody(width, height)])
}
function icon(width: number, height: number): Buffer {
  const body = bitmapBody(width, height, height * 2, 32)
  const head = Buffer.alloc(22)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(1, 4)
  head.set([width, height], 6)
  head.writeUInt16LE(32, 12)
  head.writeUInt32LE(body.length, 14)
  head.writeUInt32LE(22, 18)
  return Buffer.concat([head, body])
}
