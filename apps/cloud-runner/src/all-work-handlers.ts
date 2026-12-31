/** CLI-8: a person's answer from the list of all work (docs/cloud/all-work.md), which platform-api brings to the chat or thread that asks. */
import { AllWorkRunnerAnswer } from '@nexgile/platform-client/internal'
import type { RpcServer } from '@nexgile/server-core/transport'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { WorkTeller } from './all-work.ts'
import { personOf } from './chat-moves.ts'

/** `allWork:answer`, for platform-api's all-work service only: it checked the person's right. */
export function registerAllWorkHandlers(server: Pick<RpcServer, 'handle'>, teller: WorkTeller | null): void {
  server.handle(RPC_CHANNELS.allWork.ANSWER, (ctx, args: unknown) => {
    if (!teller) throw new CodedError('NOT_OFFERED_IN_CLOUD', 'This workspace has no list of all work.')
    return teller.answer(AllWorkRunnerAnswer.parse(args), personOf(ctx, 'Only a person answers; this call has none.'))
  })
}
