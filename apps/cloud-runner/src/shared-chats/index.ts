/** SHW-4: the chats of this workspace that are shared alone, put together from the parts of the runner and of the engine. */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { SharedChatEntry } from '@nexgile/platform-client'
import { publishedPage } from '@nexgile/server-core/artifacts/published-page'
import { getArtifactService } from '@nexgile/server-core/artifacts/service'
import { SharedCreations } from '@nexgile/server-core/shared-chats/creations'
import { type ChatToShare, SharedChatCopier } from '@nexgile/server-core/shared-chats/entries'
import { KNOWN_SECRET } from '@nexgile/server-core/shared-chats/looks'
import { sharedChatsOfProcess } from '@nexgile/server-core/shared-chats/of-process'
import { messageRulesOf } from '@nexgile/shared/message-rules'
import { logEvent } from '../log.ts'
import { secretValuesNow, withoutSecretValues } from '../telemetry/redact.ts'
import { SharedChatTeller, type SharedChatTellerOptions } from './teller.ts'

export { registerSharedChatHandlers } from './handlers.ts'
export { sharedChatsOfProcess }

/** Pages of creations until they are sent. */
const CREATIONS_FOLDER = 'shared-chat-pages'

export type SharedChatsOfRunner = SharedChatTeller<ChatToShare>

export function createSharedChats({ configDir, ...o }: Pick<SharedChatTellerOptions<ChatToShare>, 'api' | 'token' | 'workspace' | 'chats' | 'timeScale'> & { configDir: string }): SharedChatsOfRunner {
  const known = (text: string): string => withoutSecretValues(text, KNOWN_SECRET)
  const creations = new SharedCreations({
    folder: join(configDir, CREATIONS_FOLDER),
    known,
    draw: async (rootPath, id, version) => publishedPage({ workspace: { id: o.workspace()?.id ?? '', rootPath }, service: getArtifactService() }, id, version),
    changed: () => teller.hint(),
    log: reason => logEvent('runner.shared_chat_file', { result: 'not_drawn', reason }, 'warn'),
  })
  void creations.start().catch(() => {})
  const teller: SharedChatsOfRunner = new SharedChatTeller<ChatToShare>({
    ...o,
    copier: new SharedChatCopier({ known, knownNow: secretValuesNow, rules: messageRulesOf, creation: creations.of }),
    creations,
    digest: (entry: SharedChatEntry) => createHash('sha256').update(JSON.stringify(entry)).digest('hex').slice(0, 32),
    readFile: path => Bun.file(path),
  })
  return teller
}
