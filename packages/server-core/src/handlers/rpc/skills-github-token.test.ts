/** The GitHub token of the skills marketplace: a text that cannot be sent as a token is refused, not saved. */
import { expect, it } from 'bun:test'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSkillsHandlers } from './skills'

it('refuses a token with a space or a character no token has', async () => {
  const handlers = new Map<string, (ctx: unknown, token: string | null) => Promise<{ githubToken: boolean }>>()
  registerSkillsHandlers(
    { handle: (channel: string, handler: never) => { handlers.set(channel, handler) }, push: () => {} } as unknown as RpcServer,
    { platform: { logger: { info() {}, warn() {}, error() {}, debug() {} } } } as unknown as HandlerDeps,
  )
  const save = (token: string | null) => handlers.get(RPC_CHANNELS.skills.MARKETPLACE_SET_GITHUB_TOKEN)!(null, token)
  const saved = async () => (await getCredentialManager().get({ type: 'github_token' }))?.value

  expect(await save('  ghp_made_up  ')).toEqual({ githubToken: true })
  for (const wrong of ['my token', 'ghp_商城', 'ghp_😀']) await expect(save(wrong)).rejects.toThrow('This is not a GitHub token')
  expect(await saved()).toBe('ghp_made_up')
  expect(await save(null)).toEqual({ githubToken: false })
})
