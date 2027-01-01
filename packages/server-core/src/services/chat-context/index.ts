/**
 * Main-process side of the composer's `#token` context providers.
 */

import type {
  ChatContextArgumentSuggestion,
  ChatContextResolveRequest,
  ChatContextResolveResult,
  ChatContextStatus,
  ChatContextStatusRequest,
  ChatContextSuggestRequest,
  ResolvedChatContext,
} from '@nexgile/shared/protocol'
import { sessionFolders } from '@nexgile/shared/protocol'
import { basename } from 'node:path'
import { workTreesBelow } from '../coding-repos/discover'
import { gitTopLevel, isDirectory, resolveUserPath } from './files'
import { resolveFolderContext } from './folder'
import { resolveGitDiffContext } from './git-diff'
import { resolveRepositoryContext } from './repository'
import { resolveUrlContext } from './url'
import { resolveDocsContext } from './docs'
import { codebaseFolder, codebaseStatus, resolveCodebaseContext, suggestCodebaseArguments } from './codebase'
import type { ContextIgnore } from './ignore'

export { resolveFolderContext } from './folder'
export { resolveGitDiffContext } from './git-diff'
export { resolveRepositoryContext } from './repository'
export { resolveUrlContext, htmlToMarkdown } from './url'
export { resolveDocsContext, parseDocsSpec } from './docs'
export { resolveCodebaseContext, codebaseStatus, suggestCodebaseArguments, codebaseFolder, codebaseQueryFromMessage } from './codebase'
export { provideHostedCode, type HostedCode, type HostedFolderIndex } from './hosted-code'
export { projectNames } from './names'
export { checkContextFiles, createContextIgnore, type ContextIgnore, type ContextIgnoreInput } from './ignore'

export interface ChatContextEnvironment {
  /** The session's working directory, if it has one */
  workingDirectory?: string
  /** Multi-root (E2-10): the session's other folders */
  additionalDirectories?: string[]
  /** The session, so providers can tell its own data folder from a project folder */
  sessionId?: string
  /**
   * The agent ignore files (E6-4). Providers that list or read project files leave out what they
   * exclude, as the agent's own tools do. The RPC handler always passes it.
   */
  ignore?: ContextIgnore
}

export async function resolveChatContext(
  request: Pick<ChatContextResolveRequest, 'provider' | 'argument' | 'message'>,
  env: ChatContextEnvironment,
): Promise<ChatContextResolveResult> {
  try {
    let item: ResolvedChatContext
    switch (request.provider) {
      case 'folder':
        item = await resolveFolderContext(request.argument, await folderBase(request.argument, env), { ignore: env.ignore })
        break
      case 'git':
        item = await acrossSessionFolders(env, dir => resolveGitDiffContext(request.argument, dir, { ignore: env.ignore }), (items) => {
          const mode = (request.argument ?? 'diff').toLowerCase() === 'staged' ? 'git staged' : 'git diff'
          return `${mode} (${items.length} repositories)`
        })
        break
      case 'repository':
        item = await acrossSessionFolders(env, dir => resolveRepositoryContext(dir, { ignore: env.ignore }), (items) => `${items.length} folders`)
        break
      case 'url':
        item = await resolveUrlContext(request.argument)
        break
      case 'docs':
        item = await resolveDocsContext(request.argument, env.workingDirectory)
        break
      case 'codebase':
        item = await resolveCodebaseContext(request.argument, request.message, codebaseFolder(env.workingDirectory, env.sessionId), { ignore: env.ignore })
        break
      default:
        return { ok: false, error: `Unknown context provider: #${String(request.provider)}` }
    }
    return { ok: true, item }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * The folder a `#folder` argument is relative to. In a multi-root session (E2-10) that is the
 * first session folder where it names a folder; an argument may also start with the name of one
 * of the session's folders (`#folder api/src`).
 */
export async function folderBase(argument: string | undefined, env: ChatContextEnvironment): Promise<string | undefined> {
  const folders = sessionFolders(env.workingDirectory, env.additionalDirectories)
  const typed = argument?.trim()
  if (folders.length <= 1 || !typed) return env.workingDirectory
  for (const folder of folders) {
    if (await isDirectory(resolveUserPath(typed, folder))) return folder
  }
  const first = typed.split(/[\\/]/)[0]
  const named = folders.find(folder => basename(folder) === first)
  // Relative to the named folder's parent, so `api/src` is `<api folder>/src`
  if (named) return resolveUserPath('..', named)
  return env.workingDirectory
}

/** Most repositories below one folder that a token puts together. */
const MAX_REPOSITORIES_BELOW = 10

/** Each folder, or, where it is in no repository but holds some (a cloud workspace's folder), those: the changes are in them. */
async function withRepositoriesBelow(folders: string[]): Promise<string[]> {
  const all = await Promise.all(folders.map(async (folder) => {
    if (!(await isDirectory(folder)) || await gitTopLevel(folder)) return [folder]
    const below = (await workTreesBelow(folder)).slice(0, MAX_REPOSITORIES_BELOW)
    return below.length > 0 ? below : [folder]
  }))
  return [...new Set(all.flat())]
}

/**
 * Run a provider on every folder of the session (multi-root, E2-10) and put the results together,
 * one per repository, also of a folder that only holds repositories. With one folder (or one repository) it is the provider's own result; when
 * no folder gives a result, the first folder's error stands.
 */
async function acrossSessionFolders(
  env: ChatContextEnvironment,
  resolve: (dir: string | undefined) => Promise<ResolvedChatContext>,
  label: (items: ResolvedChatContext[]) => string,
): Promise<ResolvedChatContext> {
  const folders = await withRepositoriesBelow(sessionFolders(env.workingDirectory, env.additionalDirectories))
  if (folders.length <= 1) return resolve(folders[0] ?? env.workingDirectory)
  const items: ResolvedChatContext[] = []
  let firstError: unknown = null
  for (const folder of folders) {
    try {
      const item = await resolve(folder)
      if (items.some(seen => seen.attrs?.repository && seen.attrs.repository === item.attrs?.repository)) continue
      items.push(item)
    } catch (error) {
      firstError ??= error
    }
  }
  if (items.length === 0) throw firstError ?? new Error('Nothing to add')
  if (items.length === 1) return items[0]!
  const repositories = items.map(item => item.attrs?.repository).filter((r): r is string => !!r)
  const { repository: _repository, ...attrs } = items[0]!.attrs ?? {}
  return {
    label: label(items),
    body: items.map(item => item.body).join('\n\n'),
    attrs: { ...attrs, repositories: repositories.join(', ') },
  }
}

/** A provider's live status for the `#` menu, or null when it has none to show. */
export async function chatContextStatus(
  request: Pick<ChatContextStatusRequest, 'provider'>,
  env: ChatContextEnvironment,
): Promise<ChatContextStatus | null> {
  switch (request.provider) {
    case 'codebase':
      return codebaseStatus(codebaseFolder(env.workingDirectory, env.sessionId))
    default:
      return null
  }
}

/** Argument suggestions for what was typed after a token; none for providers without them. */
export async function suggestChatContextArguments(
  request: Pick<ChatContextSuggestRequest, 'provider' | 'query' | 'limit'>,
  env: ChatContextEnvironment,
): Promise<ChatContextArgumentSuggestion[]> {
  switch (request.provider) {
    case 'codebase':
      return suggestCodebaseArguments(codebaseFolder(env.workingDirectory, env.sessionId), request.query, Math.min(Math.max(request.limit ?? 20, 1), 50), env.ignore)
    default:
      return []
  }
}
