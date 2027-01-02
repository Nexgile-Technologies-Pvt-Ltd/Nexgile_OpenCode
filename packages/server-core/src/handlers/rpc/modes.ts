/**
 * Settings → Modes (MSH-05): the Coding Agent's `updateCustomMode`, `deleteCustomMode`,
 * `exportMode`, `importMode`, `getSystemPrompt` and `checkRulesDirectory` messages as RPCs.
 * Files: `<config>/custom_modes.yaml`, the folder's `.nexgilemodes` and
 * `<config>/mode-prompts.json` (see `@nexgile/shared/modes/custom-modes-store`).
 */

import { existsSync } from '@nexgile/shared/utils/guarded-fs'
import { readFile } from '@nexgile/shared/utils/guarded-fs-promises'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { pushTyped, requestClientOpenFileDialog, type RpcServer } from '@nexgile/server-core/transport'
import { watchModeFiles } from './mode-file-watcher'
import type { CustomModeSource, ModeConfig, ModePromptField, ModePromptOverride } from '@nexgile/shared/modes'
import type { HandlerDeps } from '../handler-deps'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.modes.LIST,
  RPC_CHANNELS.modes.SAVE,
  RPC_CHANNELS.modes.DELETE_CHECK,
  RPC_CHANNELS.modes.DELETE,
  RPC_CHANNELS.modes.SAVE_PROMPT,
  RPC_CHANNELS.modes.RESET_PROMPT_FIELD,
  RPC_CHANNELS.modes.SET_INSTRUCTIONS,
  RPC_CHANNELS.modes.EXPORT,
  RPC_CHANNELS.modes.IMPORT,
  RPC_CHANNELS.modes.SYSTEM_PROMPT,
  RPC_CHANNELS.modes.RULES_HAS_CONTENT,
  RPC_CHANNELS.modes.OPEN_CONFIG,
  RPC_CHANNELS.modes.OPEN_RULES_FILE,
] as const

const PROMPT_FIELDS = new Set<ModePromptField>(['roleDefinition', 'description', 'whenToUse', 'customInstructions'])

/** The workspace and the folder whose `.nexgilemodes` is read (the session's, else the workspace's). */
async function locate(workspaceId: string, workingDirectory?: string) {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
  const { resolveNexgileProjectRoot } = await import('@nexgile/shared/nexgile-project')
  // A thin client may pass a local path that does not exist on this server
  const folder = workingDirectory && existsSync(workingDirectory) ? workingDirectory : undefined
  const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath: workspace.rootPath, workingDirectory: folder })
  return { workspace, workingDirectory: folder, projectRoot }
}

const store = () => import('@nexgile/shared/modes/custom-modes-store')

const sourceOf = (value: unknown): CustomModeSource => (value === 'project' ? 'project' : 'global')

export function registerModesHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = (message: string) => deps.platform.logger?.info(message)

  server.handle(RPC_CHANNELS.modes.LIST, async (_ctx, workspaceId: string, workingDirectory?: string) => {
    const { workspace, projectRoot } = await locate(workspaceId, workingDirectory)
    // Live reload (MSH-06): a change to a mode file or rules folder makes the clients list them again
    const { resolveConfigDir } = await import('@nexgile/shared/config/paths')
    watchModeFiles(workspace.id, projectRoot, resolveConfigDir(), () => {
      pushTyped(server, RPC_CHANNELS.modes.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id)
    })
    return (await store()).listModes({ projectRoot })
  })

  server.handle(RPC_CHANNELS.modes.SAVE, async (_ctx, workspaceId: string, workingDirectory: string | undefined, slug: string, config: ModeConfig, options?: { isNew?: boolean }) => {
    if (typeof slug !== 'string' || !config || typeof config !== 'object') throw new Error('A mode needs a slug and its settings')
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    const saved = (await store()).saveCustomMode(slug, { ...config, source: sourceOf(config.source) }, { projectRoot }, { isNew: options?.isNew === true })
    log(`MODES_SAVE: ${saved.source} mode "${saved.slug}"${options?.isNew ? ' (new)' : ''}`)
    return saved
  })

  server.handle(RPC_CHANNELS.modes.DELETE_CHECK, async (_ctx, workspaceId: string, workingDirectory: string | undefined, slug: string) => {
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    return (await store()).checkDeleteCustomMode(slug, { projectRoot })
  })

  server.handle(RPC_CHANNELS.modes.DELETE, async (_ctx, workspaceId: string, workingDirectory: string | undefined, slug: string) => {
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    // Agent files go to the trash, as in the Coding Agent (deleted where there is none)
    const trash = deps.platform.trashItem
    await (await store()).deleteCustomMode(slug, { projectRoot }, trash ? file => trash(file) : undefined)
    log(`MODES_DELETE: "${slug}"`)
  })

  server.handle(RPC_CHANNELS.modes.SAVE_PROMPT, async (_ctx, slug: string, override: ModePromptOverride | null) => {
    if (typeof slug !== 'string' || !slug) throw new Error('A mode slug is required')
    return (await store()).saveModePrompt(slug, override ?? undefined)
  })

  server.handle(RPC_CHANNELS.modes.RESET_PROMPT_FIELD, async (_ctx, slug: string, field: ModePromptField) => {
    if (typeof slug !== 'string' || !PROMPT_FIELDS.has(field)) throw new Error('Unknown mode field')
    return (await store()).resetModePromptField(slug, field)
  })

  server.handle(RPC_CHANNELS.modes.SET_INSTRUCTIONS, async (_ctx, text: string) => {
    ;(await store()).saveGlobalModeInstructions(typeof text === 'string' ? text : '')
  })

  server.handle(RPC_CHANNELS.modes.EXPORT, async (_ctx, workspaceId: string, workingDirectory: string | undefined, slug: string) => {
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    return (await store()).exportMode(slug, { projectRoot })
  })

  // Import: the person picks an exported YAML file; its modes are written to Global or the folder
  server.handle(RPC_CHANNELS.modes.IMPORT, async (ctx, workspaceId: string, workingDirectory: string | undefined, source: CustomModeSource) => {
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    const choice = await requestClientOpenFileDialog(server, ctx.clientId, {
      title: 'Import Mode',
      properties: ['openFile'],
      filters: [{ name: 'YAML', extensions: ['yaml', 'yml'] }],
    })
    const filePath = choice.canceled ? undefined : choice.filePaths[0]
    if (!filePath) return { ok: false, canceled: true }
    let content: string
    try {
      content = await readFile(filePath, 'utf-8')
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    const result = (await store()).importModes(content, sourceOf(source), { projectRoot })
    log(`MODES_IMPORT: ${filePath} → ${sourceOf(source)}: ${result.ok ? `ok (${result.slug})` : result.error}`)
    return result
  })

  // Preview System Prompt: what a session in this folder gets in the mode, with the workspace's default AI connection
  server.handle(RPC_CHANNELS.modes.SYSTEM_PROMPT, async (_ctx, workspaceId: string, workingDirectory: string | undefined, slug: string) => {
    const { workspace, workingDirectory: folder } = await locate(workspaceId, workingDirectory)
    const { getSystemPrompt, PI_PROMPT_BACKEND_NAME } = await import('@nexgile/shared/prompts/system')
    const { resolveBackendContext } = await import('@nexgile/shared/agent/backend')
    const { loadWorkspaceConfig } = await import('@nexgile/shared/workspaces')
    const { currentSessionBrowserContext } = await import('@nexgile/shared/modes/session-prompt')
    const { provider } = resolveBackendContext({ workspaceDefaultConnectionSlug: loadWorkspaceConfig(workspace.rootPath)?.defaults?.defaultLlmConnection })
    return getSystemPrompt(undefined, undefined, workspace.rootPath, folder, undefined, provider === 'anthropic' ? undefined : PI_PROMPT_BACKEND_NAME, undefined, undefined, 'coding', undefined, undefined, undefined, slug, currentSessionBrowserContext('coding', true))
  })

  server.handle(RPC_CHANNELS.modes.RULES_HAS_CONTENT, async (_ctx, workspaceId: string, workingDirectory: string | undefined, slug: string) => {
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    return (await store()).modeRulesFolderHasContent(slug, { projectRoot })
  })

  server.handle(RPC_CHANNELS.modes.OPEN_RULES_FILE, async (_ctx, workspaceId: string, workingDirectory: string | undefined, slug: string | null, scope: CustomModeSource) => {
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    return (await store()).ensureRulesFile(typeof slug === 'string' && slug ? slug : null, sourceOf(scope), { projectRoot })
  })

  server.handle(RPC_CHANNELS.modes.OPEN_CONFIG, async (_ctx, workspaceId: string, workingDirectory: string | undefined, source: CustomModeSource) => {
    const { projectRoot } = await locate(workspaceId, workingDirectory)
    return (await store()).ensureModesFile(sourceOf(source), { projectRoot })
  })
}
