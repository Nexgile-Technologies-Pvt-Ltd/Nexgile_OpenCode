import { expect, test } from 'bun:test'
import { mkdtemp, writeFile, unlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { registerFilesHandlers } from './files'
import type { RpcServer } from '../../transport'
import type { HandlerDeps } from '../handler-deps'

test('file existence RPC distinguishes files, directories, missing paths and invalid input', async () => {
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>()
  registerFilesHandlers({ handle: (channel: string, handler: any) => handlers.set(channel, handler) } as unknown as RpcServer, {} as HandlerDeps)
  const exists = handlers.get(RPC_CHANNELS.file.EXISTS)!
  const root = await mkdtemp(join(tmpdir(), 'output-exists-'))
  try {
    const file = join(root, 'result.txt')
    await writeFile(file, 'result')
    expect(await exists({}, file)).toBe(true)
    expect(await exists({}, root)).toBe(false)
    await unlink(file)
    expect(await exists({}, file)).toBe(false)
    await expect(exists({}, 'bad\0path')).rejects.toThrow()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
