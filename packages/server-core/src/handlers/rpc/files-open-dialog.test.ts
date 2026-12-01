import { describe, expect, test } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { registerFilesHandlers } from './files'
import type { RpcServer } from '../../transport'
import type { HandlerDeps } from '../handler-deps'

// `file:openDialog` (WEB-14): a project Library's pick says so in the spec the client gets, so the
// web app checks the Library's limits before it uploads; the desktop's dialog ignores the field.
function setup(answer: { canceled: boolean; filePaths: string[] } = { canceled: false, filePaths: ['/a'] }) {
  const handlers = new Map<string, (...args: any[]) => Promise<unknown>>()
  const asked: Array<[string, string, unknown]> = []
  const server = {
    handle: (channel: string, handler: any) => handlers.set(channel, handler),
    invokeClient: async (clientId: string, channel: string, spec: unknown) => {
      asked.push([clientId, channel, spec])
      return answer
    },
  }
  registerFilesHandlers(server as unknown as RpcServer, {} as HandlerDeps)
  const open = (...args: unknown[]) => handlers.get(RPC_CHANNELS.file.OPEN_DIALOG)!({ clientId: 'c1' }, ...args)
  return { open, asked }
}

const BASE = { properties: ['openFile', 'multiSelections'], filters: [{ name: 'All Files', extensions: ['*'] }] }

describe('file:openDialog', () => {
  test('with no options the spec is as before', async () => {
    const { open, asked } = setup()
    expect(await open()).toEqual(['/a'])
    expect(asked).toEqual([['c1', 'client:openFileDialog', BASE]])
  })

  test('purpose library is passed on to the client', async () => {
    const { open, asked } = setup()
    await open({ purpose: 'library' })
    expect(asked[0]![2]).toEqual({ ...BASE, purpose: 'library' })
  })

  test('anything else is ignored: other purposes, other fields, a string, null', async () => {
    for (const options of [{ purpose: 'other' }, { purpose: 'library ', extra: 1 }, 'library', null, 42, { properties: ['openDirectory'] }]) {
      const { open, asked } = setup()
      await open(options)
      expect(asked[0]![2]).toEqual(BASE)
    }
  })

  test('a cancelled pick answers no paths', async () => {
    const { open } = setup({ canceled: true, filePaths: [] })
    expect(await open({ purpose: 'library' })).toEqual([])
  })
})
