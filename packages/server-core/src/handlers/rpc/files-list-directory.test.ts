import { afterAll, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS, type DirectoryListingResult } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { hideExplorerEntries } from '../../services/explorer'
import { registerFilesHandlers } from './files'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'folder-picker-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('fs:listDirectory, the folder picker', () => {
  it('offers no folder that the host keeps for itself, and one of the same name anywhere else', async () => {
    const handlers = new Map<string, (ctx: unknown, path: string) => Promise<DirectoryListingResult>>()
    registerFilesHandlers({ handle: (channel: string, handler: any) => handlers.set(channel, handler) } as unknown as RpcServer, {} as HandlerDeps)
    const names = async (path: string) => {
      const listing = await handlers.get(RPC_CHANNELS.fs.LIST_DIRECTORY)!({}, path)
      expect(listing.totalEntries).toBe(listing.entries.length)
      return listing.entries.map(entry => entry.name)
    }
    for (const folder of ['.index', '.code-graph', 'acme/.index', 'notes']) mkdirSync(join(root, folder), { recursive: true })
    hideExplorerEntries(root, ['.index', '.code-graph'])
    expect(await names(root)).toEqual(['acme', 'notes'])
    expect(await names(`${root}/acme/..`)).toEqual(['acme', 'notes'])
    expect(await names(join(root, 'acme'))).toEqual(['.index'])
  })
})
