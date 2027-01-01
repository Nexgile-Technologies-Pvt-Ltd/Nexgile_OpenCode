/** SHW-4: what platform-api asks of the workspace about a chat that is shared alone (docs/cloud/share-a-chat.md). It checked the person's right. */
import { SharedChatAskedLook, SharedChatRunnerAnswer, SharedChatWords } from '@nexgile/platform-client/internal'
import type { RpcServer } from '@nexgile/server-core/transport'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { personOf } from '../chat-moves.ts'
import type { SharedChatTeller } from './teller.ts'

const NO_PERSON = 'Only a person writes in a shared chat; this call has none.'

/** `sharedChats:*`, for platform-api's shared-chats service only. The words and answers of a reader are of whoever the call acts for. */
export function registerSharedChatHandlers(server: Pick<RpcServer, 'handle'>, teller: Pick<SharedChatTeller<unknown>, 'answer' | 'follow' | 'look' | 'say'> | null): void {
  const here = () => {
    if (!teller) throw new CodedError('NOT_OFFERED_IN_CLOUD', 'The chats of this workspace can not be shared one by one.')
    return teller
  }
  const { FOLLOW, LOOK, SAY, ANSWER } = RPC_CHANNELS.sharedChats
  server.handle(FOLLOW, async () => { here().follow() })
  server.handle(LOOK, async (_ctx, args: unknown) => {
    const { chatId, hides } = SharedChatAskedLook.parse(args)
    return here().look(chatId, hides)
  })
  server.handle(SAY, async (ctx, args: unknown) => {
    const words = SharedChatWords.parse(args)
    return here().say({ ...words, from: { ...words.from, id: personOf(ctx, NO_PERSON) } })
  })
  server.handle(ANSWER, async (ctx, args: unknown) => {
    const answer = SharedChatRunnerAnswer.parse(args)
    return here().answer({ ...answer, from: { ...answer.from, id: personOf(ctx, NO_PERSON) } })
  })
}
