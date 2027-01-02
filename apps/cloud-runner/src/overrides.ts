/**
 * The runner's replacements for core handlers that read or write files by path (RUN-10 step 4).
 *
 * On the desktop these handlers accept the person's home folder, the temporary folder and the
 * workspace's folders (`validateFilePath`), because the computer is the person's. On a runner the
 * home folder (`/data/home`) is the runner's own, holding tool state such as `~/.claude` and Git and
 * GitHub CLI settings, so:
 *
 * - `file:readUserAttachment`, which on the desktop reads any absolute path ("the path implies
 *   consent", `handlers/rpc/files.ts`), reads only a file inside `<workspace root>/.nexgile/uploads/`
 *   (WEB-02's upload folder), by its real path; anything else answers `null` and logs `rpc.path_refused`
 *   (channel and `principal.sub`, never the path);
 * - the other path channels (`CONFINED_PATH_CHANNELS`: files and folders by path, Git in a folder, the
 *   composer's `#folder`, Library copies, and the folder whose `.nexgile` settings are read or written)
 *   accept only paths whose real path is inside the workspace's folders (`getWorkbenchAllowedDirs`: its
 *   root, working folder and its sessions' folders) or the temporary folder, and there nothing that the agent's
 *   file tools may not read either (`isClosedInCloud`: the secrets and sign-ins of one person), then call core's
 *   handler, which applies its own checks too. A refused path throws "Access denied" like core's own check does.
 *   The folder picker (`folderPickerOverride`) also shows the way down to those folders.
 *
 * The composer's `#url` (`chatContext:resolve` with `provider: 'url'`) is resolved by the runner and
 * fetches public addresses only (`url-guard.ts`).
 *
 * Working folders (RUN-03, `WORKING_FOLDER_CHANNELS`): a session, project or task, the workspace's default
 * and a session's extra folders may name only a folder inside the checkouts folder (`NEXGILE_WORKSPACE_ROOT`)
 * or the temporary folder, by real path, because each of them becomes one of the workspace's folders above.
 * A session with no folder (`none`) keeps its session folder, as on the desktop.
 *
 * Settings files the app's editor opens (WEB-09, `CONFIG_FILE_CHANNELS`): Edit mcp.json, Create hooks and a mode's
 * config or rules file make the file and answer its path, which the editor then reads through the workbench's
 * confined channels. The person's own files (`user` or `global` scope) would be the runner's own, in its home and
 * config folders, so those scopes are refused before anything is made, and a workspace or project file's path must
 * be inside the workspace's folders.
 *
 * Repository trust (RUN-05, `trust/channels.ts`): `trust:add` and `trust:remove` take only a connected repository's
 * checkout root, with the trust record and audit events of `cloud-workspace:trust-repository`.
 *
 * AI providers (RUN-11, `providers/channels.ts`): the provider setup's address, provider and size checks, the limit
 * on connection tests, the sign-ins' gate and the `llm_connection.*` events.
 *
 * Settings > Browser (RUN-18, `browser-settings.ts`): the test accounts' limits and the `browser_secret.*` and
 * `browser_project_file.*` events.
 *
 * Sources (WEB-16, `sources/channels.ts`): `oauth:start` takes only the hosted callback and records the sign-in with
 * platform-api before it answers; `sources:create` takes a local folder only inside the workspace.
 */
import { tmpdir, homedir } from 'node:os'
import { realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path'
import { type HandlerDeps, realPathOf } from '@nexgile/server-core/handlers'
import { getEditorFileDirs, getWorkbenchAllowedDirs } from '@nexgile/server-core/handlers/rpc/workbench'
import { WORKSPACE_UPLOADS_DIR } from '@nexgile/server-core/handlers/rpc/files-upload'
import type { RequestContext } from '@nexgile/server-core/transport'
import { isClosedInCloud } from '@nexgile/shared/agent/cloud-path-guard'
import { checkoutFolderOf, getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import { parseTaskYaml } from '@nexgile/shared/tasks'
import { CodedError, RPC_CHANNELS, type DirectoryListingResult } from '@nexgile/shared/protocol'
import type { ChannelOverride } from './channel-guard.ts'
import { isInside } from './config.ts'
import { DISK_FULL_CHANNELS, diskFullOverride } from './disk-watch.ts'
import { logEvent } from './log.ts'
import { enqueueRunnerEvents } from './events-outbox.ts'
import { providerOverrides, type ProviderChannelOptions } from './providers/channels.ts'
import { browserSettingsOverrides, type BrowserSettingsOverrideOptions } from './browser-settings.ts'
import { setupImportOverrides } from './setup-import.ts'
import { sourceOverrides, type SourceChannelOptions } from './sources/channels.ts'
import { SignInStarters } from './sources/oauth-start-guard.ts'
import { sessionReaperOverride } from './session-reaper.ts'
import { trustOverrides } from './trust/channels.ts'
import { urlContextOverride } from './url-guard.ts'

/** Where `file:uploadToWorkspace` writes (WEB-02), the one folder `file:readUserAttachment` reads on a runner. */
export const UPLOADS_FOLDER = WORKSPACE_UPLOADS_DIR

async function realOrNull(path: string): Promise<string | null> {
  try {
    return await realpath(path)
  } catch {
    return null
  }
}

function pathRefused(ctx: RequestContext, channel: string): void {
  logEvent('rpc.path_refused', { channel, sub: ctx.principal?.sub ?? null }, 'warn')
}

/** The caller's workspace root, or null when the caller has none. */
const engineWorkspaceRoot = (workspaceId: string): string | null => getWorkspaceByNameOrId(workspaceId)?.rootPath ?? null

/** `file:readUserAttachment`: only files in the workspace's uploads folder. */
export function readUserAttachmentOverride(
  options: { channel?: string; workspaceRoot?: (workspaceId: string) => string | null } = {},
): ChannelOverride {
  const channel = options.channel ?? RPC_CHANNELS.file.READ_USER_ATTACHMENT
  const workspaceRoot = options.workspaceRoot ?? engineWorkspaceRoot
  return core => async (ctx, path: unknown, ...rest: unknown[]) => {
    const refuse = () => {
      pathRefused(ctx, channel)
      return null
    }
    const root = ctx.workspaceId ? workspaceRoot(ctx.workspaceId) : null
    if (!root || typeof path !== 'string' || !isAbsolute(path)) return refuse()
    const uploads = await realOrNull(join(root, UPLOADS_FOLDER))
    const real = await realOrNull(path)
    if (!uploads || !real || real === uploads || !isInside(real, uploads)) return refuse()
    const result = await core(ctx, real, ...rest)
    // Read by its real path; a folder swapped for a link meanwhile is caught here and the result dropped.
    if ((await realOrNull(real)) !== real) return refuse()
    return result
  }
}

/** What a path extractor may ask about the call: the folders of a session (its working directory first). */
export interface PathContext {
  sessionFolders(sessionId: unknown): string[]
}

/** Which arguments of a call are paths (`undefined` and `null` are optional paths left out). */
export type PathsOf = (args: unknown[], at: PathContext) => unknown[]

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? value as Record<string, unknown> : {})
const asList = (value: unknown): unknown[] => (Array.isArray(value) ? value : [value])
/** The argument at `i`. */
const arg = (i: number): PathsOf => args => [args[i]]
/** The argument at `i`, a path or a list of paths. */
const list = (i: number): PathsOf => args => asList(args[i])
/** A field of the object at `i`, a path or a list of paths. */
const field = (i: number, key: string): PathsOf => args => asList(record(args[i])[key])
const both = (...parts: PathsOf[]): PathsOf => (args, at) => parts.flatMap(part => part(args, at))
const firstArg = arg(0)
const searchArgs: PathsOf = both(field(0, 'root'), field(0, 'roots'), field(0, 'paths'), field(0, 'skipPaths'))

/**
 * A `#folder` typed in the composer (`chatContext:resolve`'s `argument`, `chatContext:suggest`'s
 * `query`): as server-core reads it (`resolveUserPath`), relative to each of the session's folders, or
 * to the home folder when it has none, so `#folder ../../config` and `#folder .ssh` are caught too.
 */
const contextFolder = (key: 'argument' | 'query'): PathsOf => (args, at) => {
  const request = record(args[0])
  const out: unknown[] = [request.workingDirectory]
  const typed = typeof request[key] === 'string' ? (request[key] as string).trim() : ''
  if (request.provider === 'folder' && typed) {
    if (typed === '~' || typed.startsWith('~/') || typed.startsWith('~\\') || isAbsolute(typed)) out.push(typed)
    else {
      const bases = typeof request.workingDirectory === 'string' && request.workingDirectory ? [request.workingDirectory] : at.sessionFolders(request.sessionId)
      out.push(...(bases.length ? bases : [homedir()]).map(base => join(base, typed)))
    }
  }
  return out
}

/**
 * Channels that take a path, and where it is in their arguments: files and folders read or written by
 * path, Git run in a folder, and the folder whose `.nexgile` settings are read or written (the
 * `workingDirectory` most settings channels take). Working folders themselves (sessions, tasks and
 * projects that name a folder) are `WORKING_FOLDER_CHANNELS`.
 */
export const CONFINED_PATH_CHANNELS: Readonly<Record<string, PathsOf>> = {
  [RPC_CHANNELS.file.EXISTS]: firstArg,
  [RPC_CHANNELS.file.READ]: firstArg,
  [RPC_CHANNELS.file.READ_DATA_URL]: firstArg,
  [RPC_CHANNELS.file.READ_PREVIEW_DATA_URL]: firstArg,
  [RPC_CHANNELS.file.READ_BINARY]: firstArg,
  [RPC_CHANNELS.file.STAT]: firstArg,
  [RPC_CHANNELS.file.READ_ATTACHMENT]: firstArg,
  [RPC_CHANNELS.file.OFFICE_PREVIEW]: firstArg,
  // SHW-8: the folder that a file from the person's computer is added to
  [RPC_CHANNELS.file.UPLOAD_TO_WORKSPACE]: field(1, 'folder'),
  [RPC_CHANNELS.file.IMPORT_TRANSFER]: field(1, 'folder'),
  [RPC_CHANNELS.shell.OPEN_FILE]: firstArg,
  [RPC_CHANNELS.shell.SHOW_IN_FOLDER]: firstArg,
  [RPC_CHANNELS.fs.SEARCH]: firstArg,
  [RPC_CHANNELS.workbench.READ_TEXT_FILE]: firstArg,
  [RPC_CHANNELS.workbench.WRITE_TEXT_FILE]: firstArg,
  [RPC_CHANNELS.workbench.LIST_FILES]: firstArg,
  [RPC_CHANNELS.workbench.READ_DIRECTORY]: firstArg,
  [RPC_CHANNELS.workbench.EXPLORER_STATUS]: firstArg,
  [RPC_CHANNELS.workbench.SEARCH_TEXT]: searchArgs,
  [RPC_CHANNELS.workbench.REPLACE_TEXT]: searchArgs,
  // SHW-7: what an editor asks a suggestion for, and the other files that go with it
  [RPC_CHANNELS.workbench.COMPLETE_CODE]: both(field(0, 'root'), field(0, 'path'), field(0, 'open')),
  // Git in a folder: fileDiff shows an untracked file's text, init and stage would take in any folder
  [RPC_CHANNELS.sourceControl.STATUS]: firstArg,
  [RPC_CHANNELS.sourceControl.INIT]: firstArg,
  [RPC_CHANNELS.sourceControl.STAGE]: firstArg,
  [RPC_CHANNELS.sourceControl.UNSTAGE]: firstArg,
  [RPC_CHANNELS.sourceControl.DISCARD]: firstArg,
  [RPC_CHANNELS.sourceControl.FILE_DIFF]: firstArg,
  [RPC_CHANNELS.sourceControl.COMMIT]: firstArg,
  [RPC_CHANNELS.sourceControl.BRANCHES]: firstArg,
  [RPC_CHANNELS.sourceControl.CREATE_BRANCH]: firstArg,
  [RPC_CHANNELS.sourceControl.SWITCH_BRANCH]: firstArg,
  [RPC_CHANNELS.sourceControl.FETCH]: firstArg,
  [RPC_CHANNELS.sourceControl.PULL]: firstArg,
  [RPC_CHANNELS.sourceControl.PUSH]: firstArg,
  [RPC_CHANNELS.sourceControl.SYNC]: firstArg,
  [RPC_CHANNELS.sourceControl.STOP]: firstArg,
  [RPC_CHANNELS.sourceControl.GENERATE_COMMIT_MESSAGE]: arg(1),
  [RPC_CHANNELS.git.GET_BRANCH]: firstArg,
  [RPC_CHANNELS.git.LIST_REPOS]: list(1),
  [RPC_CHANNELS.git.CREATE_WORKTREE]: both(field(1, 'gitDir'), list(2)),
  // The composer's context: #folder reads up to 120,000 characters of a folder's files
  [RPC_CHANNELS.chatContext.RESOLVE]: contextFolder('argument'),
  [RPC_CHANNELS.chatContext.SUGGEST]: contextFolder('query'),
  [RPC_CHANNELS.chatContext.STATUS]: field(0, 'workingDirectory'),
  [RPC_CHANNELS.chatContext.CHECK_FILES]: field(0, 'paths'),
  [RPC_CHANNELS.chatContext.NAMES]: field(0, 'workingDirectory'),
  // Copied into a project's Library, so readable afterwards
  [RPC_CHANNELS.projects.CHECK_FOLDER]: arg(1),
  [RPC_CHANNELS.projects.LIBRARY_ADD_FILES]: list(2),
  [RPC_CHANNELS.projects.LIBRARY_ADD_FOLDER]: arg(2),
  [RPC_CHANNELS.projects.LIBRARY_REPLACE]: arg(3),
  [RPC_CHANNELS.projects.UPLOAD_ASSET]: field(2, 'sourcePath'),
  [RPC_CHANNELS.projects.CREATE]: args => asList(record(args[1]).assets ?? []).map(asset => record(asset).sourcePath),
  // WEB-14: a file sent to object storage for the browser to download
  [RPC_CHANNELS.file.EXPORT_TRANSFER]: field(1, 'path'),
  [RPC_CHANNELS.file.EXPORT_FOLDER]: field(1, 'path'),
  [RPC_CHANNELS.plugins.INSTALL_FROM_FOLDER]: arg(1),
  [RPC_CHANNELS.plugins.LIST_INVOCATIONS]: arg(1),
  [RPC_CHANNELS.plugins.RESOLVE_INVOCATION]: arg(2),
  [RPC_CHANNELS.plugins.COMMANDS_LIST]: arg(1),
  [RPC_CHANNELS.plugins.COMMANDS_CREATE]: arg(1),
  // Its file argument is checked by core against the command files it lists
  [RPC_CHANNELS.plugins.COMMANDS_DELETE]: arg(1),
  [RPC_CHANNELS.mcpConfig.PROJECT_DECIDE]: arg(1),
  [RPC_CHANNELS.threads.CHECK_GITHUB_CLI]: arg(1),
  [RPC_CHANNELS.designSystem.GET]: firstArg,
  [RPC_CHANNELS.designSystem.SAVE_AS_DEFAULT]: firstArg,
  [RPC_CHANNELS.designSystem.EDIT]: firstArg,
  // The folder whose .nexgile settings (skills, specs, steering, agents, modes, hooks) are read or written
  [RPC_CHANNELS.skills.GET]: arg(1),
  [RPC_CHANNELS.skills.GET_SETTINGS]: arg(1),
  [RPC_CHANNELS.skills.GET_POLICY]: arg(1),
  [RPC_CHANNELS.skills.CREATE]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.skills.DELETE_AT]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.skills.SET_MODES]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.skills.MARKETPLACE_SEARCH]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.skills.MARKETPLACE_INSTALL]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.skills.MARKETPLACE_UPDATE]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.skills.MARKETPLACE_UNINSTALL]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.skills.MARKETPLACE_DETAIL]: arg(1),
  [RPC_CHANNELS.skills.MARKETPLACE_INSTALLED]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.specs.LIST]: arg(1),
  [RPC_CHANNELS.specs.GET]: arg(2),
  [RPC_CHANNELS.specs.CREATE]: field(1, 'workingDirectory'),
  [RPC_CHANNELS.specs.DELETE]: arg(2),
  [RPC_CHANNELS.specs.APPROVE_PHASE]: arg(3),
  [RPC_CHANNELS.specs.REOPEN_PHASE]: arg(3),
  [RPC_CHANNELS.specs.RUN_TASKS]: field(2, 'workingDirectory'),
  [RPC_CHANNELS.specs.SYNC_FILES]: arg(2),
  [RPC_CHANNELS.specs.PREPARE_PROPERTY_TESTS]: arg(2),
  [RPC_CHANNELS.steering.LIST]: arg(1),
  [RPC_CHANNELS.steering.GET]: arg(1),
  [RPC_CHANNELS.steering.CREATE]: arg(1),
  [RPC_CHANNELS.steering.SAVE]: arg(1),
  [RPC_CHANNELS.steering.DELETE]: arg(1),
  [RPC_CHANNELS.steeringDocs.GENERATE]: arg(1),
  [RPC_CHANNELS.setupImport.LOOK]: arg(1),
  [RPC_CHANNELS.setupImport.TAKE]: arg(1),
  [RPC_CHANNELS.setupImport.SET_KEYS]: arg(1),
  [RPC_CHANNELS.setupImport.LET_RUN]: arg(1),
  [RPC_CHANNELS.customAgents.LIST]: arg(1),
  [RPC_CHANNELS.customAgents.CREATE]: arg(1),
  [RPC_CHANNELS.customAgents.SET_DEFAULT]: arg(2),
  [RPC_CHANNELS.modes.LIST]: arg(1),
  [RPC_CHANNELS.modes.SAVE]: arg(1),
  [RPC_CHANNELS.modes.DELETE_CHECK]: arg(1),
  [RPC_CHANNELS.modes.DELETE]: arg(1),
  [RPC_CHANNELS.modes.EXPORT]: arg(1),
  [RPC_CHANNELS.modes.IMPORT]: arg(1),
  [RPC_CHANNELS.modes.SYSTEM_PROMPT]: arg(1),
  [RPC_CHANNELS.modes.RULES_HAS_CONTENT]: arg(1),
  [RPC_CHANNELS.hooks.LIST]: arg(1),
  [RPC_CHANNELS.hooks.GET]: arg(3),
  [RPC_CHANNELS.hooks.SAVE]: arg(2),
  [RPC_CHANNELS.hooks.DELETE]: arg(3),
  [RPC_CHANNELS.hooks.SET_ENABLED]: arg(4),
  [RPC_CHANNELS.hooks.RUN]: arg(3),
  [RPC_CHANNELS.hooks.GET_TRUST]: arg(1),
  [RPC_CHANNELS.hooks.APPROVE]: arg(1),
  [RPC_CHANNELS.hooks.NEVER]: arg(1),
  [RPC_CHANNELS.hooks.REVOKE]: arg(1),
  [RPC_CHANNELS.hooks.RETRY_MIGRATION]: arg(1),
  // The settings files the app's editor opens (WEB-09; their scopes: CONFIG_FILE_CHANNELS)
  [RPC_CHANNELS.modes.OPEN_CONFIG]: arg(1),
  [RPC_CHANNELS.modes.OPEN_RULES_FILE]: arg(1),
  [RPC_CHANNELS.hooks.OPEN_FILE]: arg(2),
  // An export to a folder writes a file there; a shared artifact is read from the path given
  [RPC_CHANNELS.artifacts.EXPORT]: field(1, 'folder'),
  [RPC_CHANNELS.artifacts.IMPORT_SHARED]: field(1, 'path'),
}

/** Whether every path is inside the workspace's folders or the temporary folder, and none is or holds what the runner keeps to itself. */
export async function insideWorkspaceFolders(paths: unknown[], allowedDirs: string[]): Promise<boolean> {
  const allowed = (await Promise.all([...allowedDirs, tmpdir()].filter(Boolean).map(dir => realOrNull(normalize(dir))))).filter((d): d is string => !!d)
  for (const value of paths) {
    if (value === undefined || value === null) continue
    if (typeof value !== 'string') return false
    const expanded = value === '~' || value.startsWith('~/') ? join(homedir(), value.slice(1)) : value
    if (!isAbsolute(expanded)) return false
    const real = await realPathOf(normalize(expanded))
    if (!allowed.some(dir => isInside(real, dir)) || isClosedInCloud(real)) return false
  }
  return true
}

/** A session's folders, its working directory first, from the session manager. */
export function sessionFoldersOf(deps: HandlerDeps): PathContext['sessionFolders'] {
  return sessionId => {
    if (typeof sessionId !== 'string' || !sessionId) return []
    const sm = deps.sessionManager as Partial<{
      getSessionWorkingDirectory(id: string): string | undefined | null
      getSessionSnapshot(id: string): { workingDirectory?: string | null; additionalDirectories?: string[] } | undefined | null
    }>
    const snapshot = sm.getSessionSnapshot?.(sessionId)
    const folders = [sm.getSessionWorkingDirectory?.(sessionId) ?? snapshot?.workingDirectory, ...(snapshot?.additionalDirectories ?? [])]
    return folders.filter((f): f is string => typeof f === 'string' && f.length > 0)
  }
}

/** A path that is not in the workspace: `/`, `/data`, a repository that is not connected. */
export const OUTSIDE_WORKSPACE_REFUSED = 'This path is outside the workspace\'s folders. In the cloud, only files in them can be opened.'

/** A path in a chat's own folder that is not there any more: Source Control, the terminal and the files of a finished thread. */
export const CHAT_FOLDER_GONE = 'This chat\'s folder is not there any more. The folder of a finished thread is removed; its changes are in its branch and its pull request.'

/**
 * The runner answers before it has read its chats, and a page that was open asks at once: until then the folder of its
 * chat is not known, and a refusal left that chat without its folder's skills and specs. A read that failed is no reason
 * to wait: the workspace's own folders are known all the same.
 */
async function chatsAreRead(deps: HandlerDeps): Promise<void> {
  await (deps.sessionManager as Partial<HandlerDeps['sessionManager']>).waitForSessionsLoaded?.().catch(() => undefined)
}

/** The folders a channel's paths must be in: the editor also opens the skills, commands and agents that Settings lists. */
function foldersOfChannel(channel: string, deps: HandlerDeps, workspaceId: string | null | undefined): string[] {
  if (channel === RPC_CHANNELS.workbench.READ_TEXT_FILE || channel === RPC_CHANNELS.workbench.WATCH_FILES) return getEditorFileDirs(deps, workspaceId, 'read')
  if (channel === RPC_CHANNELS.workbench.WRITE_TEXT_FILE) return getEditorFileDirs(deps, workspaceId, 'write')
  return getWorkbenchAllowedDirs(deps, workspaceId)
}

/** The channels of the Toolkit whose folder is optional: the open chat's, for what that folder adds to the workspace's own. */
const OPEN_CHATS_FOLDER = /^(skills|specs|steering|customAgents|modes|hooks):|^plugins:(listInvocations|resolveInvocation|commands)/

/**
 * A chat keeps its folder when the folder goes: a finished thread's worktree is removed, a repository's checkout failed.
 * For the Toolkit's channels such a folder counts as none, as when no chat is open: a refusal left Skills, Modes and the
 * others empty for as long as that chat was open.
 */
async function withoutGoneFolder(args: unknown[], paths: unknown[], folders: string[]): Promise<unknown[]> {
  const gone = new Set<unknown>()
  for (const path of paths) {
    if (typeof path === 'string' && folders.includes(path) && !(await realOrNull(path))) gone.add(path)
  }
  if (gone.size === 0) return args
  const isGone = (value: unknown) => gone.has(value)
  return args.map(value => {
    if (isGone(value)) return undefined
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    return Object.fromEntries(Object.entries(value).filter(([, field]) => !isGone(field)))
  })
}

/** Whether one of the paths is in a chat's folder that is gone: such a path is refused for that, not as a foreign one. */
async function inGoneFolder(paths: unknown[], folders: string[]): Promise<boolean> {
  for (const path of paths) {
    if (typeof path !== 'string' || !isAbsolute(path)) continue
    const folder = folders.find(dir => isInside(normalize(path), normalize(dir)))
    if (folder && !(await realOrNull(folder))) return true
  }
  return false
}

export function confinedPathOverride(channel: string, deps: HandlerDeps, pathsOf: PathsOf): ChannelOverride {
  const at: PathContext = { sessionFolders: sessionFoldersOf(deps) }
  return core => async (ctx, ...given: unknown[]) => {
    await chatsAreRead(deps)
    const args = OPEN_CHATS_FOLDER.test(channel)
      ? await withoutGoneFolder(given, pathsOf(given, at), getWorkbenchAllowedDirs(deps, ctx.workspaceId))
      : given
    const folders = foldersOfChannel(channel, deps, ctx.workspaceId)
    if (!(await insideWorkspaceFolders(pathsOf(args, at), folders))) {
      pathRefused(ctx, channel)
      throw new Error((await inGoneFolder(pathsOf(args, at), folders)) ? CHAT_FOLDER_GONE : OUTSIDE_WORKSPACE_REFUSED)
    }
    return core(ctx, ...args)
  }
}

/**
 * The channels that take every file or folder a page shows, to watch them. One of them may lie outside the workspace,
 * such as the tab of a link that leads out of it and was refused: it is left out here, since refusing the whole call
 * left every other open file unwatched, and a change the agent or a colleague made to it was not shown.
 */
export const WATCHED_PATH_CHANNELS: readonly string[] = [RPC_CHANNELS.workbench.WATCH_FILES, RPC_CHANNELS.workbench.WATCH_FOLDERS]

export function watchedPathsOverride(channel: string, deps: HandlerDeps): ChannelOverride {
  return core => async (ctx, paths: unknown, ...rest: unknown[]) => {
    await chatsAreRead(deps)
    const allowed = foldersOfChannel(channel, deps, ctx.workspaceId)
    const inside = await Promise.all(asList(paths).map(async path => ((await insideWorkspaceFolders([path], allowed)) ? path : undefined)))
    return core(ctx, inside.filter(path => typeof path === 'string'), ...rest)
  }
}

/**
 * The folder picker. `~` is where it starts when the form names no folder yet: the checkouts folder, not the runner's
 * own home folder, and with one repository that repository, since there is nothing to choose on the way to it. A folder above the workspace's folders lists only the way to them, so the picker's path leads back
 * up and into another repository; what else is there stays unsaid.
 */
export function folderPickerOverride(deps: HandlerDeps, workspaceRoot: string | null): ChannelOverride {
  return core => async (ctx, dirPath: unknown, ...rest: unknown[]) => {
    await chatsAreRead(deps)
    const asked = dirPath === '~' && workspaceRoot ? workspaceRoot : dirPath
    const allowed = getWorkbenchAllowedDirs(deps, ctx.workspaceId)
    if (await insideWorkspaceFolders([asked], allowed)) return core(ctx, asked, ...rest)
    // The app's own folder of the workspace (its chats, sources and settings) is no folder to work in
    const own = ctx.workspaceId ? getWorkspaceByNameOrId(ctx.workspaceId)?.rootPath : undefined
    const folders = own ? allowed.filter(dir => !isInside(dir, own)) : allowed
    let way = workspaceRoot && typeof asked === 'string' ? await wayToFolders(asked, workspaceRoot, folders) : null
    while (dirPath === '~' && workspaceRoot && way?.entries.length === 1) {
      const [only] = way.entries
      if (!only!.onTheWay) return core(ctx, only!.path, ...rest)
      way = await wayToFolders(only!.path, workspaceRoot, folders)
    }
    if (!way) {
      pathRefused(ctx, RPC_CHANNELS.fs.LIST_DIRECTORY)
      throw new Error(OUTSIDE_WORKSPACE_REFUSED)
    }
    return way
  }
}

/** The folders of `asked` that lead to one of `folders` below `workspaceRoot`; null when none does. */
async function wayToFolders(asked: string, workspaceRoot: string, folders: string[]): Promise<DirectoryListingResult | null> {
  if (!isAbsolute(asked)) return null
  const currentPath = resolve(asked)
  const names = new Set<string>()
  for (const dir of folders.map(folder => resolve(folder))) {
    if (dir === currentPath || !isInside(dir, workspaceRoot) || !isInside(dir, currentPath)) continue
    // A repository whose checkout failed has no folder to go to
    if (await realOrNull(dir)) names.add(relative(currentPath, dir).split(sep)[0]!)
  }
  if (names.size === 0) return null
  const entries = [...names]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }))
    .map(name => ({ name, path: join(currentPath, name), isSymlink: false }))
    .map(entry => (folders.some(folder => resolve(folder) === entry.path) ? entry : { ...entry, onTheWay: true }))
  const breadcrumbs: DirectoryListingResult['breadcrumbs'] = []
  for (let path = currentPath; ; path = dirname(path)) {
    breadcrumbs.unshift({ name: basename(path) || path, path })
    if (dirname(path) === path) break
  }
  return {
    currentPath,
    parentPath: dirname(currentPath) === currentPath ? null : dirname(currentPath),
    breadcrumbs,
    platform: process.platform as DirectoryListingResult['platform'],
    truncated: false,
    totalEntries: entries.length,
    entries,
    onTheWay: true,
  }
}

/**
 * WEB-09: the channels that make a settings file and answer its path for the app's editor, each with the scopes a
 * runner opens: the workspace's and a folder's (`project`), never the person's own (`user`, `global`).
 */
export const CONFIG_FILE_CHANNELS: Readonly<Record<string, (args: unknown[]) => boolean>> = {
  [RPC_CHANNELS.mcpConfig.OPEN_FILE]: args => args[1] === 'workspace' || args[1] === 'project',
  [RPC_CHANNELS.modes.OPEN_CONFIG]: args => args[2] === 'project',
  [RPC_CHANNELS.modes.OPEN_RULES_FILE]: args => args[3] === 'project',
  [RPC_CHANNELS.hooks.OPEN_FILE]: args => args[1] === 'project',
}

export const CONFIG_FILE_REFUSED = 'In the cloud, the workspace\'s and its folders\' settings files open here; the runner keeps its own settings files to itself'

/**
 * A settings file's channel: a scope the runner does not open is refused (`CAPABILITY_UNAVAILABLE`) before core
 * makes anything; the path core answers (a string, or `{ path }`) must be inside the workspace's folders.
 */
export function configFileOverride(channel: string, deps: HandlerDeps): ChannelOverride {
  const opens = CONFIG_FILE_CHANNELS[channel]
  if (!opens) throw new Error(`${channel} is not a settings file channel`)
  return core => async (ctx, ...args: unknown[]) => {
    if (!opens(args)) {
      pathRefused(ctx, channel)
      throw new CodedError('CAPABILITY_UNAVAILABLE', CONFIG_FILE_REFUSED)
    }
    const result = await core(ctx, ...args)
    const path = typeof result === 'string' ? result : (result as { path?: unknown } | null)?.path
    await chatsAreRead(deps)
    if (typeof path !== 'string' || !(await insideWorkspaceFolders([path], getWorkbenchAllowedDirs(deps, ctx.workspaceId)))) {
      pathRefused(ctx, channel)
      throw new Error(OUTSIDE_WORKSPACE_REFUSED)
    }
    return result
  }
}

/** A folder given as a working folder: a non-empty string (trimmed as core trims it), or anything else as is. */
const folderValue = (value: unknown): unknown[] => {
  if (value === undefined || value === null) return []
  if (typeof value !== 'string') return [value]
  const trimmed = value.trim()
  return trimmed ? [trimmed] : []
}

/**
 * RUN-03: channels that set a working folder, and where it is in their arguments. `sessions:create`'s
 * `user_default` and `none` name no folder (the workspace's default, or the session folder).
 */
export const WORKING_FOLDER_CHANNELS: Readonly<Record<string, PathsOf>> = {
  [RPC_CHANNELS.sessions.CREATE]: args => {
    const wd = record(args[1]).workingDirectory
    return wd === 'user_default' || wd === 'none' ? [] : folderValue(wd)
  },
  [RPC_CHANNELS.sessions.COMMAND]: args => {
    const command = record(args[1])
    if (command.type === 'updateWorkingDirectory') return folderValue(command.dir)
    if (command.type === 'setAdditionalDirectories') return asList(command.dirs).flatMap(folderValue)
    return []
  },
  [RPC_CHANNELS.projects.CREATE]: args => folderValue(record(args[1]).workingDirectory),
  // SAG-01: an agent job's session works in the project's checkout
  [RPC_CHANNELS.specs.RUN_AGENT_JOB]: args => folderValue(record(args[1]).workingDirectory),
  // SAG-09: an Ask the agent turn's session reads the project's checkouts
  [RPC_CHANNELS.specs.AGENT_CHAT_SEND]: args => folderValue(record(args[1]).workingDirectory),
  // TST-4: a test execution's session reads the project's checkouts (its .nexgile/browser.json)
  [RPC_CHANNELS.specs.RUN_TEST_EXECUTION]: args => folderValue(record(args[1]).workingDirectory),
  // #793: the project's Test accounts settings read the checkouts' .nexgile/browser.json
  [RPC_CHANNELS.specs.TEST_ACCOUNTS_FILE]: args => folderValue(record(args[1]).workingDirectory),
  // HND-02: a work item's thread works in a project for the repository's checkout (one is made when there is none)
  [RPC_CHANNELS.threads.START_WORK_ITEM_THREAD]: args => folderValue(record(args[1]).folder),
  // DOR-1: and so does a thread from outside the app
  [RPC_CHANNELS.threads.START_OUTSIDE_THREAD]: args => folderValue(record(args[1]).folder),
  [RPC_CHANNELS.projects.UPDATE]: args => folderValue(record(args[2]).workingDirectory),
  // The chat that writes the plan of a task works there
  [RPC_CHANNELS.tasks.GENERATE]: args => folderValue(record(args[1]).cwd),
  [RPC_CHANNELS.workspace.SETTINGS_UPDATE]: args => (args[1] === 'workingDirectory' ? folderValue(args[2]) : []),
  // A task's `cwd` (task.yaml); a file that does not parse is refused by core's own validation
  [RPC_CHANNELS.tasks.CREATE]: args => {
    const yaml = record(args[1]).yaml
    if (typeof yaml !== 'string') return []
    try {
      return folderValue(parseTaskYaml(yaml).spec?.cwd)
    } catch {
      return []
    }
  },
}

export const WORKING_FOLDER_REFUSED = 'Access denied: in the cloud, a working folder must be inside the folder where the repositories are checked out'

/**
 * A thread works in a worktree of a checkout, in the app's own folder. A chat started from it ("Generate steering
 * docs", a spec's session) works in the same folder, so that folder counts as the checkout's it is a copy of. Any
 * other folder counts as itself.
 */
async function checkoutOfThreadFolder(folder: unknown): Promise<unknown> {
  if (typeof folder !== 'string' || !isAbsolute(folder)) return folder
  return checkoutFolderOf(await realPathOf(normalize(folder))) ?? folder
}

/**
 * The working folder check: every folder `foldersOf` finds must be inside `workspaceRoot` (the checkouts
 * folder) or the temporary folder, by real path, else the call fails with `WORKING_FOLDER_REFUSED` and
 * logs `rpc.path_refused` (the channel only). A new chat may also work in the folder of a thread; a project and the
 * workspace may not, since that folder goes when its thread is finished.
 */
export function workingFolderOverride(channel: string, workspaceRoot: string | null, foldersOf: PathsOf): ChannelOverride {
  const at: PathContext = { sessionFolders: () => [] }
  const forChat = channel === RPC_CHANNELS.sessions.CREATE
  return core => async (ctx, ...args: unknown[]) => {
    const named = foldersOf(args, at)
    const folders = forChat ? await Promise.all(named.map(checkoutOfThreadFolder)) : named
    if (folders.length > 0 && !(await insideWorkspaceFolders(folders, workspaceRoot ? [workspaceRoot] : []))) {
      pathRefused(ctx, channel)
      throw new Error(`${WORKING_FOLDER_REFUSED}${workspaceRoot ? ` (${workspaceRoot})` : ''} or the temporary folder`)
    }
    return core(ctx, ...args)
  }
}

/**
 * **Reset** in a chat's folder menu asks for the session's own data folder, which on the desktop means "no folder
 * chosen". In the cloud that folder is never a working folder: the chat goes back to the folder a new one starts in,
 * the workspace's default or the checkouts folder. Runs before the working folder check, which sees the replacement.
 */
export function resetFolderOverride(deps: HandlerDeps, workspaceRoot: string | null, defaultFolder = defaultFolderOf): ChannelOverride {
  return core => async (ctx, ...args: unknown[]) => {
    const command = record(args[1])
    const own = command.type === 'updateWorkingDirectory' && typeof command.dir === 'string' && typeof args[0] === 'string'
      ? deps.sessionManager.getSessionPath(args[0])
      : null
    const folder = own && command.dir === own ? defaultFolder(ctx.workspaceId) ?? workspaceRoot : null
    return folder ? core(ctx, args[0], { ...command, dir: folder }, ...args.slice(2)) : core(ctx, ...args)
  }
}

/** The folder a new chat of the workspace starts in, when the workspace names one. */
function defaultFolderOf(workspaceId: string | null): string | null {
  const workspace = workspaceId ? getWorkspaceByNameOrId(workspaceId) : null
  return (workspace && loadWorkspaceConfig(workspace.rootPath)?.defaults?.workingDirectory) || null
}

/**
 * Every override the runner installs over core's handlers. `chatContext:resolve` gets two: the path
 * check first, then `#url` resolved by the runner with its address checks (`url-guard.ts`). A working
 * folder channel that also takes other paths gets the working folder check first. `workspaceRoot` is
 * `NEXGILE_WORKSPACE_ROOT`; without it only the temporary folder is a working folder.
 */
export function runnerOverrides(
  deps: HandlerDeps,
  options: {
    url?: Parameters<typeof urlContextOverride>[0]
    workspaceRoot?: string
    providers?: ProviderChannelOptions
    browserSettings?: BrowserSettingsOverrideOptions
    /** WEB-16: the sign-in wrapper's starters and platform call; without them `oauth:start` refuses every start. */
    sources?: Omit<SourceChannelOptions, 'workspaceRoot'>
  } = {},
): Record<string, ChannelOverride> {
  const out: Record<string, ChannelOverride> = { [RPC_CHANNELS.file.READ_USER_ATTACHMENT]: readUserAttachmentOverride() }
  for (const [channel, pathsOf] of Object.entries(CONFINED_PATH_CHANNELS)) out[channel] = confinedPathOverride(channel, deps, pathsOf)
  for (const channel of WATCHED_PATH_CHANNELS) out[channel] = watchedPathsOverride(channel, deps)
  out[RPC_CHANNELS.fs.LIST_DIRECTORY] = folderPickerOverride(deps, options.workspaceRoot ?? null)
  for (const [channel, foldersOf] of Object.entries(WORKING_FOLDER_CHANNELS)) {
    const working = workingFolderOverride(channel, options.workspaceRoot ?? null, foldersOf)
    const confined = out[channel]
    out[channel] = confined ? core => working(confined(core)) : working
  }
  const folderChecked = out[RPC_CHANNELS.sessions.COMMAND]!
  const reset = resetFolderOverride(deps, options.workspaceRoot ?? null)
  out[RPC_CHANNELS.sessions.COMMAND] = core => reset(folderChecked(core))
  // WEB-09: the settings files the app's editor opens; the path check (when the channel takes a folder) runs first
  for (const channel of Object.keys(CONFIG_FILE_CHANNELS)) {
    const file = configFileOverride(channel, deps)
    const confined = out[channel]
    out[channel] = confined ? core => confined(file(core)) : file
  }
  const confinedResolve = out[RPC_CHANNELS.chatContext.RESOLVE]!
  const url = urlContextOverride(options.url)
  out[RPC_CHANNELS.chatContext.RESOLVE] = core => confinedResolve(url(core))
  // RUN-09: no new session while the workspace volume is full (DISK_FULL), checked before the working folder
  for (const channel of DISK_FULL_CHANNELS) {
    const diskFull = diskFullOverride()
    const earlier = out[channel]
    out[channel] = earlier ? core => diskFull(earlier(core)) : diskFull
  }
  // RUN-09: a stopped or deleted session's commands leave nothing running (session-reaper.ts)
  const reaper = sessionReaperOverride({
    workspaceRoot: engineWorkspaceRoot,
    log: (sessionId, result) => logEvent('runner.session_reaped', { sessionId, ...result }, result.left ? 'warn' : 'info'),
  })
  out[RPC_CHANNELS.sessions.CANCEL] = reaper
  out[RPC_CHANNELS.sessions.DELETE] = reaper
  // RUN-05: trust:add and trust:remove take only a connected repository's checkout, with the record and events
  Object.assign(out, trustOverrides())
  // RUN-11: the provider setup's address, provider and size checks, the connection-test limit, the sign-ins' gate
  // and the llm_connection.* events (providers/channels.ts); none of these channels has another override
  for (const [channel, override] of Object.entries(providerOverrides(options.providers))) {
    if (out[channel]) throw new Error(`${channel} has two runner overrides`)
    out[channel] = override
  }
  // RUN-18: the test accounts' limits and the browser_secret.* and browser_project_file.* events (browser-settings.ts)
  for (const [channel, override] of Object.entries(browserSettingsOverrides(options.browserSettings))) {
    if (out[channel]) throw new Error(`${channel} has two runner overrides`)
    out[channel] = override
  }
  // CLI-9: the setup.* events of a setup that was taken over; the check of the folder runs first
  for (const [channel, override] of Object.entries(setupImportOverrides(options.browserSettings?.emit ?? enqueueRunnerEvents))) {
    const confined = out[channel]
    out[channel] = confined ? core => override(confined(core)) : override
  }
  // WEB-16: oauth:start's hosted-callback wrapper and the local folder check of sources:create (sources/channels.ts)
  const sources = sourceOverrides(deps, {
    starters: options.sources?.starters ?? new SignInStarters(),
    recordSignIn: options.sources?.recordSignIn ?? null,
    workspaceRoot: options.workspaceRoot ?? null,
    ...(options.sources?.callbackUrl ? { callbackUrl: options.sources.callbackUrl } : {}),
  })
  for (const [channel, override] of Object.entries(sources)) {
    if (out[channel]) throw new Error(`${channel} has two runner overrides`)
    out[channel] = override
  }
  return out
}
