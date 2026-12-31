import { expect, it, mock } from 'bun:test'
import { RPC_CHANNELS } from '@nexgile/app-ui/shared/types'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'

let saved = { autoCapitalisation: false, spellCheck: false, sendMessageKey: 'enter', promptHints: false }
const storage = await import('@nexgile/shared/config/storage')
mock.module('@nexgile/shared/config/storage', () => ({
  ...storage,
  getAutoCapitalisation: () => saved.autoCapitalisation,
  setAutoCapitalisation: (value: boolean) => { saved.autoCapitalisation = value },
  getSpellCheck: () => saved.spellCheck,
  setSpellCheck: (value: boolean) => { saved.spellCheck = value },
  getSendMessageKey: () => saved.sendMessageKey,
  setSendMessageKey: (value: string) => { saved.sendMessageKey = value },
  getPromptHintsEnabled: () => saved.promptHints,
  setPromptHintsEnabled: (value: boolean) => { saved.promptHints = value },
}))

it('input setters broadcast the saved snapshot to all open windows', async () => {
  const handlers = new Map<string, (...args: any[]) => any>()
  const pushes: unknown[][] = []
  const server = {
    handle: (channel: string, handler: (...args: any[]) => any) => handlers.set(channel, handler),
    push: (...args: unknown[]) => { pushes.push(args) },
  } as unknown as RpcServer
    const deps: HandlerDeps = {
      sessionManager: {} as HandlerDeps['sessionManager'],
      platform: {
        appRootPath: '',
        resourcesPath: '',
        isPackaged: false,
        appVersion: '0.0.0-test',
        isDebugMode: true,
        logger: {
          info: () => {},
          warn: () => {},
          error: () => {},
          debug: () => {},
        },
        imageProcessor: {
          getMetadata: async () => null,
          process: async () => Buffer.from(''),
        },
      },
      oauthFlowStore: {
        store: () => {},
        getByState: () => null,
        remove: () => {},
        cleanup: () => {},
        dispose: () => {},
        get size() { return 0 },
      } as unknown as HandlerDeps['oauthFlowStore'],
    }


  const { registerSettingsHandlers } = await import('@nexgile/server-core/handlers/rpc/settings')
  registerSettingsHandlers(server, deps)
  for (const [channel, value] of [
    [RPC_CHANNELS.input.SET_AUTO_CAPITALISATION, true],
    [RPC_CHANNELS.input.SET_SPELL_CHECK, true],
    [RPC_CHANNELS.input.SET_SEND_MESSAGE_KEY, 'cmd-enter'],
    [RPC_CHANNELS.input.SET_PROMPT_HINTS, true],
  ] as const) {
    await handlers.get(channel)!({ clientId: 'settings-window' }, value)
    expect(pushes.at(-1)).toEqual([RPC_CHANNELS.input.SETTINGS_CHANGED, { to: 'all' }, saved])
  }
  expect(pushes).toHaveLength(4)
  expect(saved).toEqual({ autoCapitalisation: true, spellCheck: true, sendMessageKey: 'cmd-enter', promptHints: true })
  expect(await handlers.get(RPC_CHANNELS.input.GET_PROMPT_HINTS)!({ clientId: 'settings-window' })).toBe(true)
})
