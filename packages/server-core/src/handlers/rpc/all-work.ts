/**
 * The list of all work of this computer and of its cloud account's workspaces (CLI-8, docs/cloud/all-work.md): the `allWork:*` channels
 * that are local only. The work is in `all-work/service.ts`; here it gets this computer's chats, threads, cloud account and windows.
 *
 * Only the desktop app has it (`deps.chatsToCloud`): on every other server the channels are there and offer nothing.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'
import { z } from 'zod'
import { ALL_WORK_LIMITS } from '@nexgile/platform-client/schemas/all-work'
import { getWorkspaces } from '@nexgile/shared/config'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { NO_WORK, type WorkList, type WorkReply } from '@nexgile/shared/all-work/change'
import type { FoundWork } from '@nexgile/shared/all-work/cloud'
import { WORK_LIMITS } from '@nexgile/shared/all-work/types'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import { followWork, workOfProcess } from '../../all-work/of-process'
import { AllWork } from '../../all-work/service'
import type { NexgileCloudAccount } from '../../cloud/cloud-account'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.allWork.LIST,
  RPC_CHANNELS.allWork.FIND,
  RPC_CHANNELS.allWork.REPLY,
  RPC_CHANNELS.allWork.AGAIN,
] as const

const Name = z.string().min(1).max(1_000)
const Answer = z.union([z.strictObject({ text: z.string().trim().min(1).max(WORK_LIMITS.answer) }), z.strictObject({ isAllowed: z.boolean() })])

/** With the account of `cloud-specs.ts`: there is one for the whole program. */
export function makeAllWork(server: RpcServer, deps: HandlerDeps, account: Pick<NexgileCloudAccount, 'getApiToken' | 'getProfile'>, address: () => string | null): AllWork | null {
  const chats = deps.sessionManager
  const { logger } = deps.platform
  const log = { warn: (message: string) => logger.warn(message) }
  const work = deps.chatsToCloud === 'account' ? workOfProcess(chats, { home: homedir(), log }) : null
  return work && new AllWork({
    account: {
      address,
      token: at => account.getApiToken(at),
      organisations: async at => (await account.getProfile(at))?.organisations ?? null,
    },
    work,
    // The chats of a cloud workspace that this computer opens come from the cloud
    workspaces: () => getWorkspaces().filter(({ cloud }) => !cloud).map(({ id, name, rootPath }) => ({ id, name, root: rootPath })),
    follow: changed => followWork(chats, changed),
    push: change => pushTyped(server, RPC_CHANNELS.allWork.CHANGED, { to: 'all' }, change),
    count: waiting => chats.countOnIcon?.(waiting),
    file: join(CONFIG_DIR, 'all-work.json'),
    clientName: 'desktop-all-work',
    log,
  })
}

export function registerAllWorkHandlers(server: RpcServer, work: AllWork | null): void {
  server.handle(RPC_CHANNELS.allWork.LIST, async (_ctx, isOpen: unknown): Promise<WorkList> => (await work?.list(isOpen === true)) ?? NO_WORK)
  server.handle(RPC_CHANNELS.allWork.FIND, async (_ctx, words: unknown): Promise<FoundWork> =>
    (await work?.find(z.string().trim().min(1).max(ALL_WORK_LIMITS.words).parse(words))) ?? { items: [], hasMore: false, failed: [] })
  server.handle(RPC_CHANNELS.allWork.REPLY, async (_ctx, key: unknown, askId: unknown, answer: unknown): Promise<WorkReply> =>
    (await work?.reply(Name.parse(key), Name.parse(askId), Answer.parse(answer))) ?? { result: 'over' })
  server.handle(RPC_CHANNELS.allWork.AGAIN, async (): Promise<void> => { await work?.readAgain() })
}
