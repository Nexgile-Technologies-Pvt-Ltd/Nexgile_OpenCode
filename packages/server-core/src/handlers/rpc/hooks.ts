import { existsSync, watch, type FSWatcher } from 'fs'
import { basename, dirname } from 'path'
import { randomUUID } from 'crypto'
import { join } from 'path'
import { RPC_CHANNELS, type HookDetailResult, type HookMigrationStatus, type HookRunResponse, type HooksListResult, type HooksSettingsPatch, type HooksSettingsState, type HookTrustResult, type SaveHookPayload } from '@nexgile/shared/protocol'
import {
  getHookModel,
  getHookProfile,
  getHooksEnabled,
  getHooksVerboseLogging,
  isFolderTrusted,
  setHookModel,
  setHookProfile,
  setHooksEnabled,
  setHooksVerboseLogging,
} from '@nexgile/shared/config'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import { approveListedProjectHooks, listApprovableProjectHooks } from '@nexgile/shared/agent-hooks'
import {
  appendHookRunRecord,
  approveSavedProjectHook,
  areHooksEnabled,
  areProjectHooksAllowedByPolicy,
  areProjectHooksNever,
  ensureHooksJsonFile,
  ensureHooksMigrated,
  getGlobalHooksJsonPath,
  getHooksJsonApprovalState,
  getProjectHooksJsonPath,
  hookIdExists,
  hooksJsonApprovalId,
  hooksJsonPathFor,
  migrateHookFiles,
  pendingHookFileCount,
  readHookMigrationReport,
  createAgentHookRunRecord,
  forgetProjectHookApproval,
  getApprovalStateByFingerprint,
  hasChangedSinceApproval,
  revokeProjectHookApprovals,
  setProjectHooksNever,
  createHookId,
  createShellHookRunRecord,
  deleteHookFile,
  getHooksDir,
  isHookFileScope,
  listAutomationHookEntries,
  editableHooks,
  listHooksJsonEntries,
  loadAllHooks,
  loadHook,
  readHookRunRecords,
  runShellHookAction,
  saveHookFile,
  setHookFileEnabled,
  hookDefinitionToEntry,
  STARTER_HOOKS,
  starterHookDefinition,
  type HookFileScope,
  type HookRunRecord,
  type LoadedHook,
} from '@nexgile/shared/hooks'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { refuseIfChangedSince } from './changed-meanwhile'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.hooks.LIST,
  RPC_CHANNELS.hooks.GET,
  RPC_CHANNELS.hooks.SAVE,
  RPC_CHANNELS.hooks.DELETE,
  RPC_CHANNELS.hooks.SET_ENABLED,
  RPC_CHANNELS.hooks.RUN,
  RPC_CHANNELS.hooks.GET_TRUST,
  RPC_CHANNELS.hooks.APPROVE,
  RPC_CHANNELS.hooks.NEVER,
  RPC_CHANNELS.hooks.REVOKE,
  RPC_CHANNELS.hooks.SET_SETTINGS,
  RPC_CHANNELS.hooks.OPEN_FILE,
  RPC_CHANNELS.hooks.RETRY_MIGRATION,
] as const

/** Settings → Hooks (MSH-17): the switches, the model for prompt hooks and the two hooks.json files. */
function buildHooksSettings(projectRoot: string): HooksSettingsState {
  const profile = getHookProfile()
  const globalPath = hooksJsonPathFor('global', projectRoot)
  const projectPath = hooksJsonPathFor('project', projectRoot)
  return {
    enabled: getHooksEnabled(),
    verboseLogging: getHooksVerboseLogging(),
    ...(profile ? { hookProfile: profile } : {}),
    hookModel: getHookModel(),
    projectHooksAllowed: areProjectHooksAllowedByPolicy(),
    globalFile: { path: globalPath, exists: existsSync(globalPath) },
    projectFile: { path: projectPath, exists: existsSync(projectPath) },
  }
}

/** MSH-20: the migration reports of both scopes, and hook files still waiting in a hooks/ folder. */
function buildMigrationStatus(projectRoot: string): HookMigrationStatus {
  const status: HookMigrationStatus = { reports: [], pending: [] }
  for (const scope of ['global', 'project'] as const) {
    const report = readHookMigrationReport(scope, projectRoot)
    if (report) status.reports.push(report)
    const count = scope === 'project' && getHooksDir('project', projectRoot) === getHooksDir('global', projectRoot) ? 0 : pendingHookFileCount(scope, projectRoot)
    if (count > 0) {
      const reason = report?.status === 'failed' ? 'failed' : scope === 'project' && !isFolderTrusted(projectRoot) ? 'untrusted' : 'failed'
      status.pending.push({ scope, count, dir: getHooksDir(scope, projectRoot), reason })
    }
  }
  return status
}

/** What each starter hook adds to hooks.json on this machine (the gallery's "Show hooks.json entry", MSH-20). */
function starterHooksJsonEntries(): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const starter of STARTER_HOOKS) {
    try {
      out[starter.id] = hookDefinitionToEntry(starter.id, starterHookDefinition(starter, process.platform), { scope: 'project', mode: 'form' }).entry
    } catch {
      // The gallery shows the hook's own fields instead
    }
  }
  return out
}

/** The folder's project hooks and their approval, for "Review hooks" (MSH-15). */
export function buildHookTrust(projectRoot: string): HookTrustResult {
  const folderTrusted = isFolderTrusted(projectRoot)
  return {
    projectRoot,
    folderTrusted,
    never: areProjectHooksNever(projectRoot),
    // Hook files, the hooks of workspace agents and hooks.json hooks
    hooks: listApprovableProjectHooks(projectRoot).map(({ fingerprint, ...item }) => {
      const state = getApprovalStateByFingerprint(projectRoot, item.id, () => fingerprint)
      return {
        ...item,
        state,
        ...(state === 'pending' && hasChangedSinceApproval(projectRoot, item.id, () => fingerprint) ? { changed: true } : {}),
      }
    }),
  }
}

/** How long hooks:run waits for the run before answering `pending` (the RPC times out at 30s). */
const RUN_RPC_WAIT_MS = 20_000

export function resolveHooksContext(workspaceId: string, workingDirectory?: string) {
  const workspace = getWorkspaceByNameOrId(workspaceId)
  if (!workspace) throw new Error('Workspace not found')
  // A thin client may pass a local path that does not exist on this server.
  const effectiveWorkingDir = workingDirectory && existsSync(workingDirectory) ? workingDirectory : undefined
  const projectRoot = resolveNexgileProjectRoot({ workspaceRootPath: workspace.rootPath, workingDirectory: effectiveWorkingDir })
  return { workspace, projectRoot }
}

function requireFileScope(scope: unknown): HookFileScope {
  if (!isHookFileScope(scope)) throw new Error(`Hooks of scope "${String(scope)}" are not hook files`)
  return scope
}

// ---------------------------------------------------------------------------
// Live updates: watch the hook folders a client listed, push hooks:changed
// ---------------------------------------------------------------------------

const folderWatchers = new Map<string, { watcher: FSWatcher; workspaceIds: Set<string> }>()
const pendingPushes = new Map<string, ReturnType<typeof setTimeout>>()

function pushHooksChanged(server: RpcServer, workspaceId: string): void {
  const pending = pendingPushes.get(workspaceId)
  if (pending) clearTimeout(pending)
  pendingPushes.set(workspaceId, setTimeout(() => {
    pendingPushes.delete(workspaceId)
    pushTyped(server, RPC_CHANNELS.hooks.CHANGED, { to: 'workspace', workspaceId }, workspaceId)
  }, 150))
}

function watchHookFolders(server: RpcServer, workspaceId: string, dirs: string[], only?: (filename: string) => boolean): void {
  for (const dir of dirs) {
    const existing = folderWatchers.get(dir)
    if (existing) {
      existing.workspaceIds.add(workspaceId)
      continue
    }
    if (!existsSync(dir)) continue
    try {
      const workspaceIds = new Set([workspaceId])
      const watcher = watch(dir, { persistent: false }, (_event, filename) => {
        if (only && filename && !only(String(filename))) return
        for (const id of workspaceIds) pushHooksChanged(server, id)
      })
      watcher.on('error', () => {
        watcher.close()
        folderWatchers.delete(dir)
      })
      folderWatchers.set(dir, { watcher, workspaceIds })
    } catch {
      // Watching is best-effort; mutations through RPC push hooks:changed anyway.
    }
  }
}

export function registerHooksHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  // hooks.json files (MSH-20): the project's .nexgile/ and the config folder, which holds much else
  const watchHooksJson = (workspaceId: string, projectRoot: string) => {
    watchHookFolders(server, workspaceId, [dirname(getProjectHooksJsonPath(projectRoot)), getHooksDir('project', projectRoot)])
    watchHookFolders(server, workspaceId, [dirname(getGlobalHooksJsonPath())], filename => basename(filename) === 'hooks.json' || filename.startsWith('hooks'))
  }
  const changed = (workspaceId: string, projectRoot: string) => {
    watchHooksJson(workspaceId, projectRoot)
    pushHooksChanged(server, workspaceId)
  }

  const listHooks = (workspaceId: string, workingDirectory?: string): HooksListResult => {
    const { workspace, projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    // The hooks.json-backed hooks (the older hook files move in first, MSH-20)
    const { hooks: loaded, issues } = loadAllHooks(projectRoot, { workspaceRootPath: workspace.rootPath })
    const automations = listAutomationHookEntries(workspace.rootPath, projectRoot)
    let hooksJson: ReturnType<typeof listHooksJsonEntries> = []
    try {
      hooksJson = listHooksJsonEntries(projectRoot, workspace.rootPath)
    } catch (error) {
      log?.warn?.(`HOOKS_LIST: hooks.json hooks could not be listed: ${error instanceof Error ? error.message : String(error)}`)
    }
    const hooks = editableHooks(loaded, hooksJson)
    const projectHooksDir = getHooksDir('project', projectRoot)
    const globalHooksDir = getHooksDir('global', projectRoot)
    // hooks.json lives in .nexgile/, Claude Code's settings files in .claude/
    watchHooksJson(workspaceId, projectRoot)
    watchHookFolders(server, workspaceId, [join(projectRoot, '.claude')])
    log?.info(`HOOKS_LIST: ${hooks.length} hook(s), ${issues.length} invalid, ${automations.length} from automations.json, ${hooksJson.length} other hooks.json and Claude Code hooks (project root ${projectRoot})`)
    return {
      projectRoot,
      projectHooksDir,
      globalHooksDir,
      projectHooksJsonPath: getProjectHooksJsonPath(projectRoot),
      globalHooksJsonPath: getGlobalHooksJsonPath(),
      hooks,
      issues,
      automations,
      hooksJson,
      migration: buildMigrationStatus(projectRoot),
      starterHooksJson: starterHooksJsonEntries(),
      settings: buildHooksSettings(projectRoot),
    }
  }

  // The panel's hooks (hooks.json), their load issues, automations.json agent-event entries and the migration
  server.handle(RPC_CHANNELS.hooks.LIST, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<HooksListResult> => {
    return listHooks(workspaceId, workingDirectory)
  })

  // MSH-20: Retry after a failed migration of the hook files
  server.handle(RPC_CHANNELS.hooks.RETRY_MIGRATION, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<HooksListResult> => {
    const { workspace, projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    for (const scope of ['global', 'project'] as const) {
      const report = migrateHookFiles(scope, projectRoot, { workspaceRootPaths: [workspace.rootPath] })
      if (report) log?.info(`HOOKS_MIGRATE: ${scope} ${report.status}${report.error ? `: ${report.error}` : ''}`)
    }
    ensureHooksMigrated(projectRoot, { workspaceRootPath: workspace.rootPath })
    pushHooksChanged(server, workspaceId)
    return listHooks(workspaceId, workingDirectory)
  })

  server.handle(RPC_CHANNELS.hooks.GET, async (_ctx, workspaceId: string, scope: string, id: string, workingDirectory?: string): Promise<HookDetailResult | null> => {
    const { workspace, projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    if (scope === 'automation') {
      const automation = listAutomationHookEntries(workspace.rootPath, projectRoot).find(entry => entry.id === id)
      if (!automation) return null
      return { scope, id, projectRoot, automation, runs: [] }
    }
    const fileScope = requireFileScope(scope)
    const loaded = loadHook(projectRoot, fileScope, id)
    if (!loaded) return null
    return {
      scope: fileScope,
      id,
      projectRoot,
      ...(loaded.hook ? { hook: loaded.hook } : {}),
      ...(loaded.issue ? { issue: loaded.issue } : {}),
      raw: loaded.raw,
      runs: readHookRunRecords(workspace.rootPath, { scope: fileScope, hookId: id }),
    }
  })

  // Create (no id) or replace a hook file; validated, so nothing invalid is written
  server.handle(RPC_CHANNELS.hooks.SAVE, async (_ctx, workspaceId: string, payload: SaveHookPayload, workingDirectory?: string): Promise<LoadedHook> => {
    const { projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    const scope = requireFileScope(payload.scope)
    const id = payload.id ?? createHookId(projectRoot, scope, payload.hook.name)
    if (payload.createOnly && hookIdExists(projectRoot, scope, id)) {
      throw new Error(`A hook named "${id}" already exists`)
    }
    // What does not load (a hand-written mistake) has nothing to hold it against: the person puts it right
    const stored = payload.basedOn ? loadHook(projectRoot, scope, id)?.hook?.hook : undefined
    if (stored) refuseIfChangedSince(stored, payload.basedOn)
    const saved = saveHookFile(projectRoot, scope, id, payload.hook)
    // A project hook the user writes in the app is theirs: approve it as saved (MSH-15)
    if (scope === 'project') approveSavedProjectHook(projectRoot, saved)
    log?.info(`HOOKS_SAVE: ${saved.filePath}`)
    changed(workspaceId, projectRoot)
    return saved
  })

  server.handle(RPC_CHANNELS.hooks.DELETE, async (_ctx, workspaceId: string, scope: string, id: string, workingDirectory?: string) => {
    const { projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    const fileScope = requireFileScope(scope)
    const deleted = deleteHookFile(projectRoot, fileScope, id)
    if (fileScope === 'project') forgetProjectHookApproval(projectRoot, hooksJsonApprovalId(id))
    log?.info(`HOOKS_DELETE: ${scope}/${id}${deleted ? '' : ' (not found)'}`)
    changed(workspaceId, projectRoot)
  })

  server.handle(RPC_CHANNELS.hooks.SET_ENABLED, async (_ctx, workspaceId: string, scope: string, id: string, enabled: boolean, workingDirectory?: string) => {
    const { projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    setHookFileEnabled(projectRoot, requireFileScope(scope), id, enabled)
    changed(workspaceId, projectRoot)
  })

  // Run a hook now (the panel's Run button): shell actions run and report their
  // output; agent actions start a new session with the prompt.
  server.handle(RPC_CHANNELS.hooks.RUN, async (_ctx, workspaceId: string, scope: string, id: string, workingDirectory?: string): Promise<HookRunResponse> => {
    const { workspace, projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    const fileScope = requireFileScope(scope)
    const loaded = loadHook(projectRoot, fileScope, id)
    if (!loaded) throw new Error('Hook not found')
    if (!loaded.hook) throw new Error(`The hook file is not valid: ${loaded.issue?.messages.join('; ') ?? 'unknown error'}`)
    const hook = loaded.hook
    // Settings → Hooks → Enable hooks off stops every hook, the Run button's too (MSH-17)
    if (!areHooksEnabled()) throw new Error('Hooks are turned off. Turn on "Enable hooks" in Settings → Hooks to run them.')
    // Project hooks run only once approved as they are now, also from the Run button (MSH-15)
    if (hook.scope === 'project') {
      if (!isFolderTrusted(projectRoot)) throw new Error('Trust this folder before running its hooks.')
      if (!areProjectHooksAllowedByPolicy()) throw new Error('Project hooks are switched off by your machine-wide policy ("allowProjectHooks" in your global hooks.json).')
      const state = hook.entry ? getHooksJsonApprovalState(projectRoot, { scope: 'project', hook: hook.entry }) : 'pending'
      if (state !== 'approved') {
        throw new Error(state === 'never'
          ? 'Hooks of this folder are set to Never. Review hooks to approve them.'
          : 'This hook has not been approved, or it changed since it was. Review hooks to approve it.')
      }
    }
    const runId = randomUUID()
    const startedAt = Date.now()

    const run = (async (): Promise<HookRunRecord> => {
      let record: HookRunRecord
      if (hook.hook.action.type === 'shell') {
        // The Run button runs the hook like an event does: its own command, a clean environment and the JSON on stdin
        const result = await runShellHookAction(hook.hook, {
          projectRoot,
          hookId: hook.id,
          scope: hook.scope,
          trigger: 'manual',
          workspaceId,
          workspaceRootPath: workspace.rootPath,
          ...(hook.entry ? { entry: hook.entry } : {}),
        })
        record = { ...createShellHookRunRecord(hook, result, { source: 'manual', startedAt, trigger: 'manual' }), runId }
      } else {
        try {
          const { parsePromptReferences } = await import('@nexgile/shared/automations')
          const prompt = hook.hook.action.prompt
          const { sessionId } = await deps.sessionManager.executePromptAutomation({
            workspaceId,
            workspaceRootPath: workspace.rootPath,
            prompt,
            mentions: parsePromptReferences(prompt).mentions,
            automationName: hook.hook.name,
            automationId: `hook:${hook.scope}:${hook.id}`,
            triggerEvent: 'hook:manual',
            ...(projectRoot !== workspace.rootPath ? { workingDirectory: projectRoot } : {}),
            waitForCompletion: false,
          })
          record = { ...createAgentHookRunRecord(hook, { sessionId }, { source: 'manual', startedAt, trigger: 'manual' }), runId }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          record = { ...createAgentHookRunRecord(hook, { error: message }, { source: 'manual', startedAt, trigger: 'manual' }), runId }
        }
      }
      try {
        appendHookRunRecord(workspace.rootPath, record)
      } catch (error) {
        log?.warn('[Hooks] Failed to write run history:', error)
      }
      log?.info(`HOOKS_RUN: ${hook.scope}/${hook.id} ${record.ok ? 'ok' : 'failed'} in ${record.durationMs}ms`)
      pushHooksChanged(server, workspaceId)
      return record
    })()

    let waitTimer: ReturnType<typeof setTimeout> | undefined
    const finished = await Promise.race([
      run,
      new Promise<null>(resolve => { waitTimer = setTimeout(() => resolve(null), RUN_RPC_WAIT_MS) }),
    ])
    if (waitTimer) clearTimeout(waitTimer)
    return finished ? { status: 'done', run: finished } : { status: 'pending', runId }
  })

  // MSH-15: review and decide on the folder's project hooks
  server.handle(RPC_CHANNELS.hooks.GET_TRUST, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<HookTrustResult> => {
    const { projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    return buildHookTrust(projectRoot)
  })

  // Approve the listed project hooks (all of them when `ids` is omitted) as they are now
  server.handle(RPC_CHANNELS.hooks.APPROVE, async (_ctx, workspaceId: string, workingDirectory?: string, ids?: string[]): Promise<HookTrustResult> => {
    const { projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    const count = approveListedProjectHooks(projectRoot, ids)
    log?.info(`HOOKS_APPROVE: ${count} project hook(s) in ${projectRoot}`)
    changed(workspaceId, projectRoot)
    return buildHookTrust(projectRoot)
  })

  server.handle(RPC_CHANNELS.hooks.NEVER, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<HookTrustResult> => {
    const { projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    setProjectHooksNever(projectRoot)
    log?.info(`HOOKS_NEVER: ${projectRoot}`)
    changed(workspaceId, projectRoot)
    return buildHookTrust(projectRoot)
  })

  // Settings → Hooks (MSH-17): Enable hooks, Log full hook output, Model for prompt hooks
  server.handle(RPC_CHANNELS.hooks.SET_SETTINGS, async (_ctx, patch: HooksSettingsPatch) => {
    if (typeof patch?.enabled === 'boolean') setHooksEnabled(patch.enabled)
    if (typeof patch?.verboseLogging === 'boolean') setHooksVerboseLogging(patch.verboseLogging)
    if (patch?.hookModel === 'fast' || patch?.hookModel === 'session') setHookModel(patch.hookModel)
    if (patch && 'hookProfile' in patch) setHookProfile(typeof patch.hookProfile === 'string' && patch.hookProfile ? patch.hookProfile : null)
    log?.info(`HOOKS_SET_SETTINGS: ${JSON.stringify(patch)}`)
    // Machine-wide: every window's Hooks panel and Settings → Hooks list again
    pushTyped(server, RPC_CHANNELS.hooks.CHANGED, { to: 'all' }, '*')
  })

  // Create global hooks / Create project hooks, or open the file there is (never overwritten)
  server.handle(RPC_CHANNELS.hooks.OPEN_FILE, async (_ctx, workspaceId: string, scope: string, workingDirectory?: string) => {
    const { projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    if (scope !== 'global' && scope !== 'project') throw new Error(`Unknown hooks file scope "${String(scope)}"`)
    const result = ensureHooksJsonFile(scope, projectRoot)
    if (result.created) {
      log?.info(`HOOKS_OPEN_FILE: created a starter ${scope} hooks.json at ${result.path}`)
      changed(workspaceId, projectRoot)
    }
    return result
  })

  // Revoke Hook Approval: the folder's project hooks stop at their next run, and the user is asked again
  server.handle(RPC_CHANNELS.hooks.REVOKE, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<HookTrustResult> => {
    const { projectRoot } = resolveHooksContext(workspaceId, workingDirectory)
    revokeProjectHookApprovals(projectRoot)
    log?.info(`HOOKS_REVOKE: ${projectRoot}`)
    changed(workspaceId, projectRoot)
    return buildHookTrust(projectRoot)
  })
}
