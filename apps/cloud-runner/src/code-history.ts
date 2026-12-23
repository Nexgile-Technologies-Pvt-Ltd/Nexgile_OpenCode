/**
 * The runner's part of `code_history` (DBR-3.1, docs/cloud/code-history.md; the work is in
 * `@nexgile/server-core/services/code-history`): which checkout a chat means, the settings of a Git that talks to the
 * host, the notes that the code graph keeps of a file's comments, and `cloud.code_history` (OPS-16).
 *
 * Every `git` of an answer is the runner's shim, so it runs in the Git sandbox (RUN-21).
 */
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkoutOf, fileComments, getCodeGraphAccess } from '@nexgile/server-core/services/code-graph'
import { setCodeHistoryAccess } from '@nexgile/server-core/services/code-history'
import type { CodeIndexRoot } from '@nexgile/server-core/services/code-index'
import { invalidateToolLists } from '@nexgile/shared/code-graph'
import { setCodeHistoryHost } from '@nexgile/shared/code-history'
import { repositoryBelow } from './code-graph.ts'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { logEvent } from './log.ts'

/** OPS-16's switch. */
export const CODE_HISTORY_FEATURE = 'cloud.code_history'

export interface RunnerCodeHistoryOptions {
  /** The connected repositories with a checkout. */
  roots: () => CodeIndexRoot[]
  /** The runner's credential helper and transports (`runnerGitTransportArgs`). */
  gitTransportArgs?: () => string[]
}

function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/** Offers the tool; the function takes it away. */
export function startRunnerCodeHistory({ roots, gitTransportArgs }: RunnerCodeHistoryOptions): () => void {
  const isOn = () => !isFeatureDisabled(CODE_HISTORY_FEATURE)
  setCodeHistoryAccess({
    locate(folder, repository) {
      const checkout = checkoutOf(folder)
      if (checkout) return { root: checkout.top, repository: roots().find(root => real(root.mountPath) === checkout.main)?.repository }
      const below = repositoryBelow(roots(), folder, repository)
      return below && 'mountPath' in below ? { root: real(below.mountPath), repository: below.repository } : below
    },
    fetchSettings: () => gitTransportArgs?.() ?? [],
    async comments(folder, repository, file) {
      const graphs = getCodeGraphAccess()
      return graphs ? await fileComments(graphs, folder, repository, file) : null
    },
    log: fields => logEvent('code_history.answer', fields),
  })
  setCodeHistoryHost(isOn)
  let wasOn = isOn()
  const stopListening = onDisabledFeaturesChanged(() => {
    if (isOn() === wasOn) return
    wasOn = !wasOn
    invalidateToolLists()
  })
  return () => {
    stopListening()
    setCodeHistoryHost(null)
    setCodeHistoryAccess(null)
  }
}
