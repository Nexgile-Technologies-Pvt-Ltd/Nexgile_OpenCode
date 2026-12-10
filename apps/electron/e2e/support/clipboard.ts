/**
 * The system clipboard's image, read and written from the main process. Electron 44 removed `readImage` and
 * `writeImage`: the main process now has only `read()` and `write()` with W3C `ClipboardItem`s (DSK-17).
 */
import type { ElectronApplication } from '@playwright/test'

/** The clipboard's text, with Windows' CRLF line ends read as LF (Windows turns LF into CRLF on the clipboard). */
export async function clipboardText(app: ElectronApplication): Promise<string> {
  return (await app.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, '\n')
}

/** The clipboard's PNG bytes, or null when it holds no image. */
export async function clipboardPng(app: ElectronApplication): Promise<Buffer | null> {
  const base64 = await app.evaluate(async ({ clipboard }) => {
    for (const item of await clipboard.read()) {
      if (!item.types.includes('image/png')) continue
      return Buffer.from(await (await item.getType('image/png')).arrayBuffer()).toString('base64')
    }
    return null
  })
  return base64 === null ? null : Buffer.from(base64, 'base64')
}

/** The size of the clipboard's image, or 0 by 0 when it holds none (read from the PNG's header). */
export async function clipboardImageSize(app: ElectronApplication): Promise<{ width: number; height: number }> {
  const png = await clipboardPng(app)
  return png ? { width: png.readUInt32BE(16), height: png.readUInt32BE(20) } : { width: 0, height: 0 }
}

/** Puts PNG bytes on the clipboard as its only content. */
export async function writeClipboardPng(app: ElectronApplication, png: Buffer): Promise<void> {
  await app.evaluate(async ({ clipboard, ClipboardItem }, base64) => {
    const bytes = Buffer.from(base64, 'base64')
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([bytes], { type: 'image/png' }) })])
  }, png.toString('base64'))
}
