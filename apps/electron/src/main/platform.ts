/**
 * Electron platform factory — creates PlatformServices from Electron APIs.
 *
 * Extracted from main/index.ts so it can be injected into bootstrapServer()
 * without duplicating construction logic.
 */

import { readFile } from 'node:fs/promises'
import type { PlatformServices } from '../runtime/platform'
import { ensureDecodableImage } from '@nexgile/server-core/services'
import { turnOf, uprightDots } from '@nexgile/shared/utils/photo'
import { openAddress, openFileOutside } from './open-outside'

export interface ElectronPlatformOptions {
  app: Electron.App
  nativeImage: typeof import('electron').nativeImage
  shell: typeof import('electron').shell
  nativeTheme: typeof import('electron').nativeTheme
  logger: PlatformServices['logger']
  isDebugMode: boolean
  getLogFilePath?: () => string | undefined
  captureError?: (error: Error) => void
}

export function createElectronPlatform(opts: ElectronPlatformOptions): PlatformServices {
  const { app, nativeImage, shell, nativeTheme, logger } = opts

  return {
    // Login items and shortcuts can start in an unrelated working directory.
    // Resolve bundled runtimes relative to the app in both dev and packaged runs.
    appRootPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    isPackaged: app.isPackaged,
    appVersion: app.getVersion(),
    // Both can lead to something that came with a folder, such as a link that is called SKILL.md
    openExternal: (url) => openAddress(url, { open: (address) => shell.openExternal(address) }).then(() => {}),
    openPath: (p) => openFileOutside(p, { sh: shell }).then(() => {}),
    showItemInFolder: (p) => shell.showItemInFolder(p),
    trashItem: (p) => shell.trashItem(p),
    quit: () => app.quit(),
    systemDarkMode: () => nativeTheme.shouldUseDarkColors,
    imageProcessor: {
      async getMetadata(buffer) {
        const decodable = await ensureDecodableImage(buffer)
        const img = typeof decodable === 'string'
          ? nativeImage.createFromPath(decodable)
          : nativeImage.createFromBuffer(decodable)
        if (img.isEmpty()) return null
        const { width, height } = img.getSize()
        if (!width || !height) return null
        const turn = turnOf(buffer)
        return { ...(turn > 4 ? { width: height, height: width } : { width, height }), ...(turn > 1 && { isTurned: true }) }
      },
      async process(input, processOpts = {}) {
        const decodable = await ensureDecodableImage(input)
        const img = typeof decodable === 'string'
          ? nativeImage.createFromPath(decodable)
          : nativeImage.createFromBuffer(decodable)
        if (img.isEmpty()) throw new Error('Invalid image input')

        // nativeImage shows the dots as they are saved, and a photo from a telephone is often saved on its side
        const turn = turnOf(typeof decodable === 'string' ? await readFile(decodable) : decodable)
        let result = img
        if (processOpts.resize) {
          const { width: tw, height: th } = turn > 4 ? { width: processOpts.resize.height, height: processOpts.resize.width } : processOpts.resize
          const fit = processOpts.fit ?? 'inside'
          if (fit === 'inside') {
            const { width: sw, height: sh } = result.getSize()
            const scale = Math.min(tw / sw, th / sh, 1)
            result = result.resize({
              width: Math.round(sw * scale),
              height: Math.round(sh * scale),
            })
          } else {
            result = result.resize({ width: tw, height: th })
          }
        }
        if (turn > 1) {
          const { data, ...size } = uprightDots({ data: result.toBitmap(), ...result.getSize() }, turn)
          result = nativeImage.createFromBitmap(Buffer.from(data.buffer), size)
        }
        return (processOpts.format === 'jpeg')
          ? result.toJPEG(processOpts.quality ?? 90)
          : result.toPNG()
      },
    },
    logger,
    isDebugMode: opts.isDebugMode,
    getLogFilePath: opts.getLogFilePath,
    captureError: opts.captureError,
  }
}
