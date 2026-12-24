/** `file:storeAttachment`: the bytes of the person's file and the preview of it are two files, whatever the file is called. */
import { expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addWorkspace } from '@nexgile/shared/config'
import { loadStoredConfig, saveConfig } from '@nexgile/shared/config/storage'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '../../transport'
import type { HandlerDeps } from '../handler-deps'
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
