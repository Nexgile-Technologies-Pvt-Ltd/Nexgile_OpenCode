import { resolve } from 'node:path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId, getWorkspaces } from '@nexgile/shared/config'
import { getWorkspaceProjectsPath, loadWorkspaceProjects, onMemoryWritten } from '@nexgile/shared/projects'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { pickSaved } from '@nexgile/shared/utils/same-saved'
import { updateAutomationsFile } from './automations'
import { refuseIfChangedSince } from './changed-meanwhile'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.projects.GET,
  RPC_CHANNELS.projects.GET_ONE,
  RPC_CHANNELS.projects.CREATE,
  RPC_CHANNELS.projects.UPDATE,
  RPC_CHANNELS.projects.DELETE,
  RPC_CHANNELS.projects.ARCHIVE,
  RPC_CHANNELS.projects.UNARCHIVE,
  RPC_CHANNELS.projects.LIST_ASSETS,
  RPC_CHANNELS.projects.UPLOAD_ASSET,
  RPC_CHANNELS.projects.DELETE_ASSET,
  RPC_CHANNELS.projects.ADD_URL,
  RPC_CHANNELS.projects.REMOVE_URL,
  RPC_CHANNELS.projects.CHECK_FOLDER,
  RPC_CHANNELS.projects.SAVE_ENVIRONMENT,
  RPC_CHANNELS.projects.SET_SECRET,
  RPC_CHANNELS.projects.DELETE_SECRET,
  RPC_CHANNELS.projects.RUN,
  RPC_CHANNELS.projects.RUN_STATUS,
  RPC_CHANNELS.projects.STOP_RUN,
  RPC_CHANNELS.projects.LIBRARY_LIST,
  RPC_CHANNELS.projects.LIBRARY_ADD_FILES,
  RPC_CHANNELS.projects.LIBRARY_ADD_FOLDER,
  RPC_CHANNELS.projects.LIBRARY_REPLACE,
  RPC_CHANNELS.projects.LIBRARY_REMOVE,
  RPC_CHANNELS.projects.LIBRARY_RESTORE_VERSION,
  RPC_CHANNELS.projects.GET_USAGE,
] as const

export function registerProjectsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  async function broadcastChanged(workspaceId: string, workspaceRootPath: string): Promise<void> {
    const { loadWorkspaceProjects } = await import('@nexgile/shared/projects')
    const projects = loadWorkspaceProjects(workspaceRootPath)
    pushTyped(server, RPC_CHANNELS.projects.CHANGED, { to: 'workspace', workspaceId }, workspaceId, projects)
    const { threadsServiceStarted, getThreadsService } = await import('../../threads/service')
    if (threadsServiceStarted()) {
      const ids = projects.map(project => project.config.id)
      getThreadsService().projectsSaved(ids)
      getThreadsService().goals?.saved(workspaceId, ids)
    }
  }

  // The notes of a workstream changed (a colleague, an agent, the look through them): the windows that show them read them
  // again. Several notes in a row are one message.
  const toTell = new Map<string, ReturnType<typeof setTimeout>>()
  onMemoryWritten((file) => {
    const workspace = getWorkspaces().find(({ rootPath }) => resolve(getWorkspaceProjectsPath(rootPath)) === resolve(file, '../..'))
    if (!workspace || toTell.has(workspace.id)) return
    const soon = setTimeout(() => {
      toTell.delete(workspace.id)
      try {
        pushTyped(server, RPC_CHANNELS.projects.CHANGED, { to: 'workspace', workspaceId: workspace.id }, workspace.id, loadWorkspaceProjects(workspace.rootPath))
      } catch (error) {
        log.warn(`The windows were not told of the changed notes: ${error instanceof Error ? error.message : String(error)}`)
      }
    }, 50)
    soon.unref?.()
    toTell.set(workspace.id, soon)
  })

  /**
   * A workstream being deleted: its threads' chats, its coordinator's chats (the current one and
   * any earlier one a restart left) and every chat started under one of them are deleted, children
   * first; its other chats are unlinked in memory too, so a loaded chat does not write the old
   * workstream back to disk and every window hears it left (`project_id_changed`).
   */
  async function settleWorkstreamSessions(
    workspaceId: string,
    projectId: string,
    threadChats: readonly string[],
    coordinatorChat: string | undefined,
  ): Promise<{ deletedChats: number; unlinkedChats: number }> {
    const sessions = deps.sessionManager
    if (typeof sessions?.getSessions !== 'function') return { deletedChats: 0, unlinkedChats: 0 }
    await sessions.waitForSessionsLoaded?.().catch(() => undefined)
    const { COORDINATOR_MODE_SLUG } = await import('@nexgile/shared/modes')
    const { sessionsDeletedWithWorkstream } = await import('@nexgile/shared/threads/session-placement')
    const all = sessions.getSessions(workspaceId)
    const roots = new Set<string>([...threadChats, ...(coordinatorChat ? [coordinatorChat] : [])])
    for (const s of all) {
      if (s.projectId === projectId && s.hidden && s.modeSlug === COORDINATOR_MODE_SLUG) roots.add(s.id)
    }
    let deletedChats = 0
    const deleted = new Set<string>()
    if (typeof sessions.deleteSession === 'function') {
      for (const id of sessionsDeletedWithWorkstream(all, roots)) {
        try {
          await sessions.deleteSession(id)
          deleted.add(id)
          deletedChats++
        } catch (error) {
          log.warn(`Could not delete chat ${id} of project ${projectId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    let unlinkedChats = 0
    if (typeof sessions.setSessionProjectId === 'function') {
      for (const s of all) {
        if (s.projectId !== projectId || deleted.has(s.id)) continue
        try {
          await sessions.setSessionProjectId(s.id, null)
          unlinkedChats++
        } catch (error) {
          log.warn(`Could not unlink chat ${s.id} from project ${projectId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    return { deletedChats, unlinkedChats }
  }

  // Usage (PRJ-10): the project's spend (the sum of its sessions' cost) by session, model and
  // day, and its cost limit. The limit itself is saved with UPDATE (`costLimitUsd`).
  server.handle(RPC_CHANNELS.projects.GET_USAGE, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    if (!deps.sessionManager.getProjectUsage) return null
    return deps.sessionManager.getProjectUsage(workspace.id, projectIdOrSlug)
  })

  // List all projects for a workspace
  server.handle(RPC_CHANNELS.projects.GET, async (_ctx, workspaceId: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      log.error(`PROJECTS_GET: Workspace not found: ${workspaceId}`)
      return []
    }
    const { assignMissingProjectLooksOnce, loadWorkspaceProjects } = await import('@nexgile/shared/projects')
    // Projects made before new ones got a colour and an icon of their own get them, once
    const assigned = assignMissingProjectLooksOnce(workspace.rootPath)
    if (assigned > 0) log.info(`PROJECTS_GET: gave ${assigned} project(s) a colour and icon of their own`)
    return loadWorkspaceProjects(workspace.rootPath)
  })

  // Get one project (by id or slug)
  server.handle(RPC_CHANNELS.projects.GET_ONE, async (_ctx, workspaceId: string, projectIdOrSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null
    const { loadProject, loadProjectById } = await import('@nexgile/shared/projects')
    return loadProject(workspace.rootPath, projectIdOrSlug)
      ?? loadProjectById(workspace.rootPath, projectIdOrSlug)
  })

  // Create a new project (New project form, PRJ-01): name plus, optionally, its folder,
  // instructions, files, links, and a project to import instructions, files and links from.
  server.handle(RPC_CHANNELS.projects.CREATE, async (_ctx, workspaceId: string, input: import('@nexgile/shared/projects').CreateProjectInput) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const workingDirectory = input.workingDirectory?.trim() || undefined
    if (workingDirectory) {
      // The form ran "Before you start" already; check again here so a folder that went
      // away (or a caller that skipped the form) never becomes a project's folder.
      const { checkProjectFolder, folderCheckBlocksCreate } = await import('../../services/project-folder-check')
      const check = await checkProjectFolder(workingDirectory)
      if (folderCheckBlocksCreate(check)) {
        const problem = check.problems[0]
        throw new Error(`The folder cannot be read (${problem?.code ?? 'unknown'}${problem?.detail ? `: ${problem.detail}` : ''}): ${check.path}`)
      }
    }
    const { createProjectWithContext } = await import('@nexgile/shared/projects')
    const project = createProjectWithContext(workspace.rootPath, {
      name: input.name?.trim() || 'New Workstream',
      description: input.description,
      workingDirectory,
      details: input.details?.trim() || undefined,
      goal: input.goal,
      colorTheme: input.colorTheme,
      color: input.color,
      assets: input.assets,
      contextUrls: input.contextUrls,
      copyFromProjectId: input.copyFromProjectId,
      ...(typeof input.threadsOpenPullRequests === 'boolean' ? { threadsOpenPullRequests: input.threadsOpenPullRequests } : {}),
      // As in Claude, a project made here is pinned in the sidebar; the person can unpin it.
      pinned: true,
    })
    // A project made while Threads is on gets one first open (THR-03): its first look, if any,
    // is decided when its page opens.
    const { getThreadsSettings } = await import('@nexgile/shared/config')
    if (getThreadsSettings().enabled) {
      try {
        const { updateThreadsIndex } = await import('@nexgile/shared/threads')
        updateThreadsIndex(workspace.rootPath, project.slug, index => { index.firstOpenPending = true })
      } catch (error) {
        log.warn(`Could not mark ${project.slug} for its first open: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Created project: ${project.slug}${input.copyFromProjectId ? ` (imported from ${input.copyFromProjectId})` : ''}`)
    return project
  })

  // "Before you start": check a folder before it becomes a project's folder.
  server.handle(RPC_CHANNELS.projects.CHECK_FOLDER, async (_ctx, _workspaceId: string, path: string) => {
    const { checkProjectFolder } = await import('../../services/project-folder-check')
    return checkProjectFolder(path)
  })

  // ── Environment (PRJ-07) ────────────────────────────────────────────────────────────
  // Variables and commands live in config.json; a secret's value goes only to the
  // credential store (its name to config.json) and is never sent back or logged.

  async function projectFor(workspaceId: string, projectSlug: string) {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { loadProject } = await import('@nexgile/shared/projects')
    const project = loadProject(workspace.rootPath, projectSlug)
    if (!project) throw new Error(`Project not found: ${projectSlug}`)
    return { workspace, project }
  }

  server.handle(RPC_CHANNELS.projects.SAVE_ENVIRONMENT, async (
    _ctx,
    workspaceId: string,
    projectSlug: string,
    input: import('@nexgile/shared/projects').ProjectEnvironmentInput,
    basedOn?: import('@nexgile/shared/projects').ProjectEnvironmentInput,
  ) => {
    const { normalizeProjectEnvironment, updateProject } = await import('@nexgile/shared/projects')
    const { workspace, project } = await projectFor(workspaceId, projectSlug)
    const { secretNames: _secretNames, ...stored } = project.config.environment ?? {}
    refuseIfChangedSince(stored, basedOn)
    const environment = normalizeProjectEnvironment(input, project.config.environment?.secretNames ?? [])
    const updated = updateProject(workspace.rootPath, projectSlug, { environment })
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Saved the environment of project ${projectSlug} (${environment.variables?.length ?? 0} variable(s))`)
    return updated
  })

  server.handle(RPC_CHANNELS.projects.SET_SECRET, async (_ctx, workspaceId: string, projectSlug: string, name: string, value: string) => {
    const { workspace, project } = await projectFor(workspaceId, projectSlug)
    const { setProjectSecret, updateProject, withSecretName } = await import('@nexgile/shared/projects')
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    // Checks the name (and that no variable has it) before anything is stored
    const environment = withSecretName(project.config.environment, name)
    await setProjectSecret(getCredentialManager(), workspace.id, project.config.id, name, value)
    const updated = updateProject(workspace.rootPath, projectSlug, { environment })
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Stored a secret for project ${projectSlug}`)
    return updated
  })

  server.handle(RPC_CHANNELS.projects.DELETE_SECRET, async (_ctx, workspaceId: string, projectSlug: string, name: string) => {
    const { workspace, project } = await projectFor(workspaceId, projectSlug)
    const { deleteProjectSecret, updateProject, withoutSecretName } = await import('@nexgile/shared/projects')
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    await deleteProjectSecret(getCredentialManager(), workspace.id, project.config.id, name)
    const updated = updateProject(workspace.rootPath, projectSlug, { environment: withoutSecretName(project.config.environment, name) })
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Removed a secret from project ${projectSlug}`)
    return updated
  })

  // ── Run / Run setup (PRJ-07) ────────────────────────────────────────────────────────

  function runHost() {
    const host = deps.sessionManager.devServerHost
    if (!host) throw new Error('Running commands needs the desktop app')
    return host
  }

  server.handle(RPC_CHANNELS.projects.RUN, async (_ctx, workspaceId: string, projectSlug: string, kind: import('@nexgile/shared/projects').ProjectRunKind) => {
    // Anything else would start the app's command: not what was asked for
    if (kind !== 'run' && kind !== 'setup') throw new Error('Choose what to start: the workstream\'s run or its setup command')
    const { workspace, project } = await projectFor(workspaceId, projectSlug)
    if (project.config.archivedAt) throw new Error('Unarchive the workstream to run it')
    const { getProjectSecrets, projectRunEnv } = await import('@nexgile/shared/projects')
    const { getCredentialManager } = await import('@nexgile/shared/credentials')
    const secrets = (project.config.environment?.secretNames?.length ?? 0) > 0
      ? await getProjectSecrets(getCredentialManager(), workspace.id, project.config.id)
      : {}
    const { startProjectRun } = await import('../../services/project-run')
    const status = await startProjectRun(runHost(), project.config, kind, projectRunEnv(project.config, secrets))
    log.info(`Started the ${kind} command of project ${projectSlug}`)
    return status
  })

  server.handle(RPC_CHANNELS.projects.RUN_STATUS, async (_ctx, workspaceId: string, projectSlug: string) => {
    const host = deps.sessionManager.devServerHost
    if (!host) return []
    const { project } = await projectFor(workspaceId, projectSlug)
    const { getProjectRunStatus } = await import('../../services/project-run')
    return getProjectRunStatus(host, project.config)
  })

  server.handle(RPC_CHANNELS.projects.STOP_RUN, async (_ctx, workspaceId: string, projectSlug: string) => {
    const host = deps.sessionManager.devServerHost
    if (!host) return 0
    const { project } = await projectFor(workspaceId, projectSlug)
    const { stopProjectRun } = await import('../../services/project-run')
    return stopProjectRun(host, project.config)
  })

  // Update project (partial patch). Slug stays stable. `basedOn`: the same fields as the person began from, an empty one as '' or null (a field that is
  // undefined does not arrive); whoever saved one of them meanwhile is not written over.
  server.handle(RPC_CHANNELS.projects.UPDATE, async (
    _ctx,
    workspaceId: string,
    projectSlug: string,
    patch: import('@nexgile/shared/projects').ProjectConfigPatch,
    basedOn?: import('@nexgile/shared/projects').ProjectConfigPatch,
  ) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { loadProject, updateProject } = await import('@nexgile/shared/projects')
    if (basedOn) refuseIfChangedSince(pickSaved(loadProject(workspace.rootPath, projectSlug)?.config, Object.keys(basedOn)), basedOn)
    // The environment changes only through SAVE_ENVIRONMENT / SET_SECRET (checked there), and the
    // thread settings only through threads:updateProjectSettings (THR-21)
    const { environment: _environment, threadSettings: _threadSettings, ...rest } = patch ?? {}
    const updated = updateProject(workspace.rootPath, projectSlug, rest)
    await broadcastChanged(workspaceId, workspace.rootPath)
    // Queued threads wait for the cost limit (THR-24) and for a folder: once either is changed, they start if they
    // can now, not when the page is next opened.
    if ('costLimitUsd' in rest || 'workingDirectory' in rest) {
      try {
        const { getThreadsService } = await import('../../threads/service')
        void getThreadsService().runner.schedule(workspace.id, updated.id)
      } catch {
        // A host that runs no threads has nothing to start.
      }
    }
    return updated
  })

  // Delete a project (PRJ-04): only an unarchived one. Removes its folder (files, links,
  // memory), its scheduled tasks, and unbinds projectId from sessions and pages that
  // referenced it (those sessions are kept).
  // Its threads' chats and its coordinator's chats are deleted with it, and every chat started
  // under one of them (a thread's helper chats): they live only in the workstream, so once it is
  // gone nothing would list them but Recents.
  // THR-23: its thread worktrees go too, but those with unpushed work (returned, so the app names them).
  // THR-23: `options.unpushed`: **Also delete worktrees with unpushed work** was ticked.
  // ART-37: `options.artifacts`: its artifacts are kept (the default, marked "Project deleted") or deleted.
  server.handle(RPC_CHANNELS.projects.DELETE, async (ctx, workspaceId: string, projectSlug: string, options?: { unpushed?: boolean; artifacts?: 'keep' | 'delete' }) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)

    const { loadProject, deleteProject } = await import('@nexgile/shared/projects')
    const project = loadProject(workspace.rootPath, projectSlug)
    if (!project) {
      log.warn(`PROJECTS_DELETE: project ${projectSlug} not found`)
      return
    }
    if (project.config.archivedAt) {
      throw new Error('Unarchive the workstream before deleting it')
    }
    const { threadsServiceStarted, getThreadsService } = await import('../../threads/service')
    // THR-23: while another window runs the project, this one cannot delete it.
    if (threadsServiceStarted()) getThreadsService().refuseElsewhere(workspace.id, project.config.id, ctx.clientId)
    let keptWorktrees: string[] = []
    const { readThreadsIndex } = await import('@nexgile/shared/threads')
    // Read before the threads are let go of: the chats that go with the workstream
    const threadChats: string[] = []
    let coordinatorChat: string | undefined
    let hasThreads = false
    try {
      const index = readThreadsIndex(workspace.rootPath, project.config.slug)
      for (const thread of index.threads) if (thread.sessionId) threadChats.push(thread.sessionId)
      coordinatorChat = index.coordinatorSessionId
      // A coordinator with no thread yet is paused there too
      hasThreads = index.threads.length > 0 || !!coordinatorChat
    } catch {
      hasThreads = false
    }
    if (hasThreads && deps.sessionManager) {
      try {
        keptWorktrees = await getThreadsService().removeProjectThreads(workspace.id, project.config.id, { unpushed: options?.unpushed === true })
      } catch (error) {
        log.warn(`Could not remove the thread worktrees of project ${projectSlug}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    const { removeProjectAutomations } = await import('@nexgile/shared/automations/project-archive')
    const removedSchedules = await updateAutomationsFile(workspace.rootPath, (config) => {
      const removed = removeProjectAutomations(config, project.config.id)
      return { changed: removed > 0, result: removed }
    })
    const { deletedChats, unlinkedChats } = await settleWorkstreamSessions(workspace.id, project.config.id, threadChats, coordinatorChat)
    const { unbindProjectFromSessions } = await import('@nexgile/shared/sessions')
    // Chats not loaded in this window's sessions are unlinked on disk
    const touched = unlinkedChats + await unbindProjectFromSessions(workspace.rootPath, project.config.id)
    const { unbindProjectFromPages } = await import('@nexgile/shared/pages')
    const touchedPages = unbindProjectFromPages(workspace.rootPath, project.config.id)
    // Its secrets leave the credential store, and a running app is stopped (PRJ-07)
    try {
      const { deleteAllProjectSecrets } = await import('@nexgile/shared/projects')
      const { getCredentialManager } = await import('@nexgile/shared/credentials')
      await deleteAllProjectSecrets(getCredentialManager(), workspace.id, project.config.id)
    } catch (error) {
      log.warn(`Could not remove the secrets of project ${projectSlug}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (deps.sessionManager.devServerHost) {
      const { stopProjectRun } = await import('../../services/project-run')
      await stopProjectRun(deps.sessionManager.devServerHost, project.config).catch(() => 0)
    }
    // ART-37: its artifacts, as the person chose (kept unless they asked to delete them)
    let artifacts = 0
    try {
      const { getArtifactService } = await import('../../artifacts/service')
      artifacts = await getArtifactService().projectDeleted(
        { id: workspace.id, rootPath: workspace.rootPath },
        { id: project.config.id, name: project.config.name },
        options?.artifacts === 'delete' ? 'delete' : 'keep',
      )
    } catch (error) {
      log.warn(`Could not settle the artifacts of project ${projectSlug}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (threadsServiceStarted()) getThreadsService().goals?.gone(workspace.id, project.config.id)
    deleteProject(workspace.rootPath, projectSlug)
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Deleted project ${projectSlug} (deleted ${deletedChats} thread and coordinator chats; unbound ${touched} sessions, ${touchedPages} pages; removed ${removedSchedules} scheduled tasks; ${options?.artifacts === 'delete' ? 'deleted' : 'kept'} ${artifacts} artifacts; kept ${keptWorktrees.length} thread worktrees)`)
    return { keptWorktrees }
  })

  // Archive a project (PRJ-04): hidden from the sidebar and the Projects page, folder,
  // working directory and sessions untouched. Its scheduled tasks are turned off and
  // their on/off state is saved on the project, so Unarchive can put them back.
  server.handle(RPC_CHANNELS.projects.ARCHIVE, async (ctx, workspaceId: string, projectSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { loadProject, updateProject } = await import('@nexgile/shared/projects')
    const project = loadProject(workspace.rootPath, projectSlug)
    if (!project) throw new Error(`Project not found: ${projectSlug}`)
    if (project.config.archivedAt) return project.config
    const { threadsServiceStarted, getThreadsService } = await import('../../threads/service')
    // THR-23: while another window runs the project, this one cannot archive it.
    if (threadsServiceStarted()) getThreadsService().refuseElsewhere(workspace.id, project.config.id, ctx.clientId)

    const { pauseProjectSchedules } = await import('@nexgile/shared/automations/project-archive')
    const updated = await updateAutomationsFile(workspace.rootPath, (config) => {
      const states = pauseProjectSchedules(config, project.config.id)
      const hasSchedules = Object.keys(states).length > 0
      // The project is marked archived (with the saved states) before automations.json is
      // written: if that write fails, the archived project's schedules still do not run
      // (SessionManager skips them) and Unarchive has the states to restore.
      const result = updateProject(workspace.rootPath, projectSlug, {
        archivedAt: Date.now(),
        archivedScheduleStates: hasSchedules ? states : undefined,
      })
      return { changed: hasSchedules, result }
    })
    // THR-23: its coordinator and working threads stop; nothing starts while it is archived.
    if (threadsServiceStarted()) {
      await getThreadsService().archiveProject(workspace.id, project.config.id).catch((error: unknown) => {
        log.warn(`Could not stop the threads of project ${projectSlug}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Archived project ${projectSlug}`)
    return updated
  })

  // Unarchive a project (PRJ-04): back in the lists unchanged; scheduled tasks go back to
  // the on/off state they had when it was archived.
  server.handle(RPC_CHANNELS.projects.UNARCHIVE, async (_ctx, workspaceId: string, projectSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { loadProject, updateProject } = await import('@nexgile/shared/projects')
    const project = loadProject(workspace.rootPath, projectSlug)
    if (!project) throw new Error(`Project not found: ${projectSlug}`)
    if (!project.config.archivedAt) return project.config

    const { restoreProjectSchedules } = await import('@nexgile/shared/automations/project-archive')
    const states = project.config.archivedScheduleStates
    await updateAutomationsFile(workspace.rootPath, (config) => {
      restoreProjectSchedules(config, project.config.id, states)
      return { changed: !!states && Object.keys(states).length > 0, result: undefined }
    })
    // Cleared after the schedules are restored, so a failed write can be retried.
    const updated = updateProject(workspace.rootPath, projectSlug, {
      archivedAt: undefined,
      archivedScheduleStates: undefined,
    })
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Unarchived project ${projectSlug}`)
    return updated
  })

  // List assets in a project
  server.handle(RPC_CHANNELS.projects.LIST_ASSETS, async (_ctx, workspaceId: string, projectSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return []
    const { listProjectAssets } = await import('@nexgile/shared/projects')
    return listProjectAssets(workspace.rootPath, projectSlug)
  })

  // Upload an asset (base64 / text / sourcePath)
  server.handle(RPC_CHANNELS.projects.UPLOAD_ASSET, async (
    _ctx,
    workspaceId: string,
    projectSlug: string,
    input: import('@nexgile/shared/projects').UploadProjectAssetInput,
  ) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { uploadProjectAsset } = await import('@nexgile/shared/projects')
    const asset = uploadProjectAsset(workspace.rootPath, projectSlug, input)
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Uploaded asset ${asset.filename} to project ${projectSlug}`)
    return asset
  })

  // Delete an asset by filename
  server.handle(RPC_CHANNELS.projects.DELETE_ASSET, async (
    _ctx,
    workspaceId: string,
    projectSlug: string,
    filename: string,
  ) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { deleteProjectAsset } = await import('@nexgile/shared/projects')
    deleteProjectAsset(workspace.rootPath, projectSlug, filename)
    await broadcastChanged(workspaceId, workspace.rootPath)
  })

  // ============================================================
  // Library (PRJ-05): Context → Files, with where each file came from
  // ============================================================

  function requireWorkspace(workspaceId: string) {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return workspace
  }

  server.handle(RPC_CHANNELS.projects.LIBRARY_LIST, async (_ctx, workspaceId: string, projectSlug: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return []
    const { listProjectLibrary } = await import('@nexgile/shared/projects')
    return listProjectLibrary(workspace.rootPath, projectSlug)
  })

  server.handle(RPC_CHANNELS.projects.LIBRARY_ADD_FILES, async (_ctx, workspaceId: string, projectSlug: string, paths: string[]) => {
    if (!Array.isArray(paths) || paths.some(p => typeof p !== 'string')) throw new Error('Invalid file list')
    const workspace = requireWorkspace(workspaceId)
    const { addProjectLibraryFiles } = await import('@nexgile/shared/projects')
    const result = addProjectLibraryFiles(workspace.rootPath, projectSlug, paths)
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Added ${result.added.length} file(s) to the Library of project ${projectSlug}`)
    return result
  })

  server.handle(RPC_CHANNELS.projects.LIBRARY_ADD_FOLDER, async (_ctx, workspaceId: string, projectSlug: string, folderPath: string) => {
    if (typeof folderPath !== 'string' || !folderPath) throw new Error('Invalid folder')
    const workspace = requireWorkspace(workspaceId)
    const { addProjectLibraryFolder } = await import('@nexgile/shared/projects')
    const result = addProjectLibraryFolder(workspace.rootPath, projectSlug, folderPath)
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Added folder ${result.entry.name} to the Library of project ${projectSlug} (${result.leftOut} left out)`)
    return result
  })

  server.handle(RPC_CHANNELS.projects.LIBRARY_REPLACE, async (_ctx, workspaceId: string, projectSlug: string, id: string, picked?: string) => {
    if (typeof id !== 'string' || (picked !== undefined && picked !== null && typeof picked !== 'string')) throw new Error('Invalid Library entry')
    const workspace = requireWorkspace(workspaceId)
    const { replaceProjectLibraryItem } = await import('@nexgile/shared/projects')
    const result = replaceProjectLibraryItem(workspace.rootPath, projectSlug, id, picked || undefined)
    await broadcastChanged(workspaceId, workspace.rootPath)
    return result
  })

  server.handle(RPC_CHANNELS.projects.LIBRARY_REMOVE, async (_ctx, workspaceId: string, projectSlug: string, id: string) => {
    if (typeof id !== 'string') throw new Error('Invalid Library entry')
    const workspace = requireWorkspace(workspaceId)
    const { removeProjectLibraryItem } = await import('@nexgile/shared/projects')
    const removed = removeProjectLibraryItem(workspace.rootPath, projectSlug, id)
    await broadcastChanged(workspaceId, workspace.rootPath)
    return removed
  })

  // ART-03: Restore makes an earlier version the current one, as a new version.
  server.handle(RPC_CHANNELS.projects.LIBRARY_RESTORE_VERSION, async (_ctx, workspaceId: string, projectSlug: string, id: string, version: number) => {
    if (typeof id !== 'string' || !Number.isInteger(version) || version < 1) throw new Error('Invalid Library version')
    const workspace = requireWorkspace(workspaceId)
    const { restoreProjectLibraryVersion } = await import('@nexgile/shared/projects')
    const result = restoreProjectLibraryVersion(workspace.rootPath, projectSlug, id, version)
    if (result.added) await broadcastChanged(workspaceId, workspace.rootPath)
    return result
  })

  // Save a web page URL as project context (issue #60). Sessions bound to the
  // project see it in their system prompt next to the assets/ files.
  server.handle(RPC_CHANNELS.projects.ADD_URL, async (
    _ctx,
    workspaceId: string,
    projectSlug: string,
    input: import('@nexgile/shared/projects').AddProjectContextUrlInput,
  ) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { addProjectContextUrl } = await import('@nexgile/shared/projects')
    const entry = addProjectContextUrl(workspace.rootPath, projectSlug, input)
    await broadcastChanged(workspaceId, workspace.rootPath)
    log.info(`Saved context URL ${entry.url} to project ${projectSlug}`)
    return entry
  })

  // Remove a saved context URL by id (or URL)
  server.handle(RPC_CHANNELS.projects.REMOVE_URL, async (
    _ctx,
    workspaceId: string,
    projectSlug: string,
    idOrUrl: string,
  ) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const { removeProjectContextUrl } = await import('@nexgile/shared/projects')
    const removed = removeProjectContextUrl(workspace.rootPath, projectSlug, idOrUrl)
    if (removed) await broadcastChanged(workspaceId, workspace.rootPath)
    return removed
  })
}
