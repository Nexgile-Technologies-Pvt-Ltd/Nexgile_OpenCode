/** Suggestions while somebody types (SHW-7) on this computer: the person switches them on, because each one asks a model that costs. */
import { join } from 'node:path'
import { CONFIG_DIR, getCodeCompletion } from '@nexgile/shared/config'
import { registerCodeCompletionHandlers as registerShared } from '@nexgile/server-core/handlers/rpc/code-completion'
import { createCodeCompletion, createCompletionModels, createDayUse, createHiddenFiles, repositoryOf } from '@nexgile/server-core/services/code-completion'
import type { RpcServer } from '@nexgile/server-core/transport'
import { mainLog } from '../logger'
import { getLspManager } from '../lsp'
import type { HandlerDeps } from './handler-deps'

export { HANDLED_CHANNELS } from '@nexgile/server-core/handlers/rpc/code-completion'

export function registerCodeCompletionHandlers(server: RpcServer, _deps: HandlerDeps): void {
  registerShared(server, createCodeCompletion({
    models: createCompletionModels(),
    hidden: createHiddenFiles(),
    day: createDayUse(join(CONFIG_DIR, 'code-completion-day.json')),
    settings: getCodeCompletion,
    isOnByDefault: false,
    rootOf: path => repositoryOf(path),
    names: (root, path, place, limits) => getLspManager().names(root, path, place, limits),
    log: fields => mainLog.info('code completion', fields),
  }))
}
