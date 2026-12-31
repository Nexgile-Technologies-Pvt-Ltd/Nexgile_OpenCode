/**
 * **Bring your setup** (CLI-9, `@nexgile/shared/setup-import`): what a person set up in other tools, looked at and taken over into our files.
 *
 * LOOK and TAKE run where the workspace is. On a person's computer (the desktop app and the terminal program) they read its home folder. A cloud workspace has
 * no home folder of theirs: there the caller sends one, without keys, which is unpacked for that one call and deleted again. COLLECT_HOME picks it up on the
 * person's computer and answers it to the window, which hands it to the workspace that is open.
 *
 * Nothing here runs or opens anything that it finds. What was taken over is told to every window at the end, like a change of the files by hand.
 */
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { CONFIG_DIR, getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getCredentialManager } from '@nexgile/shared/credentials'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { SetupChoice, SetupHome, SetupKeys, SetupKind, SetupLook, SetupSwitchedOff, SetupTakeResult, SetupWaitingSource } from '@nexgile/shared/setup-import/types'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import { z } from 'zod'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.setupImport.LOOK,
  RPC_CHANNELS.setupImport.TAKE,
  RPC_CHANNELS.setupImport.SET_KEYS,
  RPC_CHANNELS.setupImport.LET_RUN,
  RPC_CHANNELS.setupImport.COLLECT_HOME,
] as const

const Text = z.string().max(4_000)
const Choices = z.array(z.object({ id: Text, print: z.string().max(100) })).max(5_000)
const Values = z.array(z.object({ place: z.string().max(20), name: z.string().max(500), value: z.string().max(20_000) })).max(200)
const Keys = z.object({ platform: z.enum(['win32', 'darwin', 'linux']), actions: z.record(z.string().max(200), z.string().max(200).nullable()) })
/** The files themselves are checked where they are unpacked */
const Home = z.object({
  files: z.array(z.object({
    path: Text, text: z.string().optional(), data: z.string().optional(), size: z.number().optional(),
    left: z.enum(['tooBig', 'leadsOut', 'signIn', 'keyInside', 'otherFolder', 'unknown', 'broken']).optional(),
  })),
  repositoryFolder: Text.optional(), folder: Text.optional(), platform: z.enum(['win32', 'darwin', 'linux']).optional(),
})

export function registerSetupImportHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger
  /** The program runs on the computer of the person who uses it: its home folder is theirs */
  const isOwnComputer = deps.chatsToCloud === 'account'

  const workspaceOf = (workspaceId: unknown) => {
    const workspace = typeof workspaceId === 'string' ? getWorkspaceByNameOrId(workspaceId) : null
    if (!workspace) throw new Error('Workspace not found')
    return workspace
  }

  async function withContext<T>(workspaceId: unknown, workingDirectory: unknown, home: unknown, keys: unknown, work: (context: import('@nexgile/shared/setup-import').SetupContext, workspace: ReturnType<typeof workspaceOf>) => Promise<T>): Promise<T> {
    const workspace = workspaceOf(workspaceId)
    const { unpackHome } = await import('@nexgile/shared/setup-import')
    const folder = typeof workingDirectory === 'string' && existsSync(workingDirectory) ? workingDirectory : undefined
    const sent = home === undefined || home === null ? null : unpackHome(Home.parse(home) as SetupHome)
    try {
      return await work({
        projectRoot: resolveNexgileProjectRoot({ workspaceRootPath: workspace.rootPath, workingDirectory: folder }),
        ...(sent ? sent.context : isOwnComputer ? { homeDir: homedir() } : {}),
        configDir: CONFIG_DIR,
        workspaceRoot: workspace.rootPath,
        isOneRepository: !isOwnComputer,
        // Shortcuts are the desktop app's own: a workspace elsewhere has no file for them
        ...(isOwnComputer && keys ? { keys: Keys.parse(keys) satisfies SetupKeys } : {}),
      }, workspace)
    } finally {
      sent?.remove()
    }
  }

  server.handle(RPC_CHANNELS.setupImport.LOOK, async (_ctx, workspaceId: unknown, workingDirectory?: unknown, home?: unknown, keys?: unknown): Promise<SetupLook> => {
    const { lookWithSources } = await import('@nexgile/shared/setup-import')
    return withContext(workspaceId, workingDirectory, home, keys, async context => (await lookWithSources(context, getCredentialManager())).look)
  })

  server.handle(RPC_CHANNELS.setupImport.TAKE, async (_ctx, workspaceId: unknown, workingDirectory: unknown, choices: unknown, home?: unknown, keys?: unknown): Promise<SetupTakeResult> => {
    const { takeSetup } = await import('@nexgile/shared/setup-import')
    const chosen: SetupChoice[] = Choices.parse(choices)
    return withContext(workspaceId, workingDirectory, home, keys, async (context, workspace) => {
      const result = await takeSetup(context, chosen, { store: getCredentialManager() })
      const kinds = new Set(result.taken.map(({ id }) => id.split(':')[2] as SetupKind))
      // Names of files and sources are the person's own: the log has numbers only
      log.info(`SETUP_IMPORT: ${result.taken.length} taken over (${[...kinds].join(', ')}), ${result.problems.length} not`)
      if (kinds.size) await tellWindows(workspace.id, workspace.rootPath, kinds)
      return result
    })
  })

  server.handle(RPC_CHANNELS.setupImport.SET_KEYS, async (_ctx, workspaceId: unknown, workingDirectory: unknown, id: unknown, values: unknown): Promise<SetupWaitingSource[]> => {
    const { setSourceKeys } = await import('@nexgile/shared/setup-import')
    return withContext(workspaceId, workingDirectory, null, null, async (context, workspace) => {
      const waiting = await setSourceKeys(context, Text.parse(id), Values.parse(values), getCredentialManager())
      await tellWindows(workspace.id, workspace.rootPath, new Set(['source']))
      return waiting
    })
  })

  server.handle(RPC_CHANNELS.setupImport.LET_RUN, async (_ctx, workspaceId: unknown, workingDirectory: unknown, id: unknown, print: unknown): Promise<SetupSwitchedOff[]> => {
    const { letCommandsRun } = await import('@nexgile/shared/setup-import')
    return withContext(workspaceId, workingDirectory, null, null, async (context, workspace) => {
      const left = await letCommandsRun(context, Text.parse(id), Text.parse(print))
      await tellWindows(workspace.id, workspace.rootPath, new Set(['command', 'skill']))
      return left
    })
  })

  server.handle(RPC_CHANNELS.setupImport.COLLECT_HOME, async (_ctx, repository?: unknown): Promise<SetupHome> => {
    if (!isOwnComputer) throw new Error('This is not your computer: it has no home folder of yours.')
    const { collectHome } = await import('@nexgile/shared/setup-import')
    return collectHome({ configDir: CONFIG_DIR, ...(typeof repository === 'string' && repository ? { repository } : {}) })
  })

  /** As after a change by hand: the lists in every window read their files again */
  async function tellWindows(workspaceId: string, workspaceRoot: string, kinds: ReadonlySet<SetupKind>): Promise<void> {
    const target = { to: 'workspace' as const, workspaceId }
    if (kinds.has('source')) {
      const { syncMcpJsonSources } = await import('@nexgile/shared/mcp-config')
      const { loadWorkspaceSources } = await import('@nexgile/shared/sources')
      syncMcpJsonSources(workspaceRoot)
      pushTyped(server, RPC_CHANNELS.sources.CHANGED, target, workspaceId, loadWorkspaceSources(workspaceRoot))
      pushTyped(server, RPC_CHANNELS.mcpConfig.SERVERS_CHANGED, target, workspaceId)
    }
    if (kinds.has('instructions') || kinds.has('memory')) pushTyped(server, RPC_CHANNELS.steering.CHANGED, target, workspaceId)
    if (kinds.has('hook')) pushTyped(server, RPC_CHANNELS.hooks.CHANGED, target, workspaceId)
    if (kinds.has('command')) pushTyped(server, RPC_CHANNELS.plugins.COMMAND_FILES_CHANGED, target, workspaceId)
    if (kinds.has('permission')) pushTyped(server, RPC_CHANNELS.permissions.WORKSPACE_CHANGED, target, workspaceId)
    if (kinds.has('skill')) {
      const { pushSkillsChanged } = await import('./skills')
      await pushSkillsChanged(server, workspaceId, workspaceRoot)
    }
    // The shortcuts' file is watched by the desktop app itself (KR-17)
  }
}
