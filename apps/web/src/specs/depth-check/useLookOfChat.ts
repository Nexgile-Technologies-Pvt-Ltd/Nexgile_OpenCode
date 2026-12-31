/** DPH-5: the checks of depth of the open chat, for its answers (`LookLine`): follows the one at work, and has what its buttons do. */
import { useMemo } from 'react'
import type { DepthCheck, PlatformClient } from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { serverNow } from '../../server-clock'
import type { ChatState, ChatStore } from '../agent/chat/store'
import type { LookActions } from './LookLine'
import { useAskAgain } from './follow'
import { isAtWork, wantedLook } from './words'

type Client = Pick<PlatformClient, 'call'>
export type ChatLook = (messageId: string) => LookActions

export function useLookOfChat(store: Pick<ChatStore, 'putDepth' | 'readAgain' | 'snapshot'>, state: Pick<ChatState, 'chatId' | 'messages'>, client: Client | undefined, orgId: string | null): ChatLook | undefined {
  const wanted = client && orgId ? wantedLook(state.messages, serverNow()) : null
  useAskAgain(wanted && `${state.chatId} ${wanted.messageId} ${wanted.checkId ?? ''}`, async () => {
    const { messageId, checkId } = wanted!
    if (checkId === null) {
      // nothing says yet that a check began: the answer itself will
      await store.readAgain()
      return wantedLook(store.snapshot().messages, serverNow())?.checkId === null
    }
    let check: DepthCheck
    try {
      ;({ check } = await client!.call('specs.depthCheck.get', { params: { orgId: orgId!, checkId } }))
    } catch (error) {
      if (codeOf(error) === 'not_found' || codeOf(error) === 'feature_disabled') return false
      throw error
    }
    store.putDepth(messageId, check)
    // the cards have what it added now
    if (!isAtWork(check)) await store.readAgain()
    return isAtWork(check)
  })
  return useMemo(() => {
    if (!client || !orgId) return undefined
    return (messageId) => ({
      onStop: async (check) => {
        store.putDepth(messageId, await client.call('specs.depthCheck.stop', { params: { orgId, checkId: check.id }, body: {} }))
        await store.readAgain()
      },
      onGoOn: async (check) => store.putDepth(messageId, await client.call('specs.depthCheck.again', { params: { orgId, checkId: check.id }, body: {} })),
      read: (check) => client.call('specs.depthCheck.get', { params: { orgId, checkId: check.id } }),
    })
  }, [store, client, orgId])
}
