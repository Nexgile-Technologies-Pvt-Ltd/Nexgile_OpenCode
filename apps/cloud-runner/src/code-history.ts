/**
 * The runner's part of `code_history` (DBR-3.1, docs/cloud/code-history.md; the work is in
 * `@nexgile/server-core/services/code-history`): which checkout a chat means, the settings of a Git that talks to the
 * host, the notes that the code graph keeps of a file's comments, and `cloud.code_history` (OPS-16).
 * `runnerCodeHistorySource` answers the same for platform-api (DBR-3.2, `codeHistory:lines`).
 *
 * Every `git` of an answer is the runner's shim, so it runs in the Git sandbox (RUN-21).
 */
import { realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { checkoutOf, fileComments, getCodeGraphAccess } from '@nexgile/server-core/services/code-graph'
import type { CodeHistorySource } from '@nexgile/server-core/handlers/rpc/code-history'
import { answerCodeHistoryRequest, setCodeHistoryAccess, type CodeHistoryAccess } from '@nexgile/server-core/services/code-history'
import type { CodeIndexRoot } from '@nexgile/server-core/services/code-index'
import { invalidateToolLists } from '@nexgile/shared/code-graph'
import { setCodeHistoryHost } from '@nexgile/shared/code-history'
import { repositoryBelow } from './code-graph.ts'
import { isFeatureDisabled, onDisabledFeaturesChanged } from './disabled-features.ts'
import { UnknownReadingRepository, type ReadingRepositories } from './github/reading.ts'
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

const isOn = () => !isFeatureDisabled(CODE_HISTORY_FEATURE)
const comments = async (folder: string, repository: string | undefined, file: string) => {
  const graphs = getCodeGraphAccess()
  return graphs ? await fileComments(graphs, folder, repository, file) : null
}
const log: NonNullable<CodeHistoryAccess['log']> = fields => logEvent('code_history.answer', fields)

/** Offers the tool; the function takes it away. */
export function startRunnerCodeHistory({ roots, gitTransportArgs }: RunnerCodeHistoryOptions): () => void {
  setCodeHistoryAccess({
    locate(folder, repository) {
      const checkout = checkoutOf(folder)
      if (checkout) return { root: checkout.top, repository: roots().find(root => real(root.mountPath) === checkout.main)?.repository }
      const below = repositoryBelow(roots(), folder, repository)
      return below && 'mountPath' in below ? { root: real(below.mountPath), repository: below.repository } : below
    },
    fetchSettings: () => gitTransportArgs?.() ?? [],
    comments,
    log,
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

/** RPO-5.1: the repositories that are opened on demand. */
export type CodeHistoryReading = Pick<ReadingRepositories, 'idAt' | 'openAndWait' | 'release'>

/**
 * DBR-3.2: the same history, asked by platform-api for the lines a rule rests on, at the commit they were read at. A
 * repository that is opened on demand is held for the question, so that its files stay while they are read.
 */
export function runnerCodeHistorySource({ roots, gitTransportArgs, reading }: RunnerCodeHistoryOptions & { reading: CodeHistoryReading }): CodeHistorySource {
  return {
    async lines(request, workspaceRootPath) {
      if (!isOn()) return { state: 'none', code: 'off' }
      const find = () => roots().find(root => root.repository.toLowerCase() === request.repository.toLowerCase())
      const answer = (root: CodeIndexRoot) => answerCodeHistoryRequest({
        root: real(root.mountPath),
        workspaceRootPath,
        fetchSettings: gitTransportArgs?.() ?? [],
        comments: file => comments(root.mountPath, root.repository, file),
        log,
      }, request)
      const root = find()
      if (root && !reading.idAt(root.mountPath)) return answer(root)
      try {
        await reading.openAndWait(request.repositoryId, request.session)
        const opened = find()
        return opened ? await answer(opened) : { state: 'none', code: 'not_opened' }
      } catch (error) {
        if (!(error instanceof UnknownReadingRepository)) throw error
        // The list of repositories was read again on the way: one that was connected since may be there now
        const connected = find()
        return connected ? answer(connected) : null
      } finally {
        reading.release(request.session)
      }
    },
  }
}
