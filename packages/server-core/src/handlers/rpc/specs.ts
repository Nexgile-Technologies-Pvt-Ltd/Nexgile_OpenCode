import { existsSync, readdirSync, watch, writeFileSync, type FSWatcher } from '@nexgile/shared/utils/guarded-fs'
import { dirname, join, resolve } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getProjectNexgileDir, getProjectSpecsDir, NEXGILE_PROJECT_DIR_NAME, NEXGILE_SPECS_DIR_NAME, resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import type { CreateSpecInput, SpecDocKind, SpecPhaseApprovalResult, SpecPropertyTestsPrepared, SpecRunTasksInput, SpecRunTasksResult, SpecSyncFilesResult, SpecSyncFilesStarted, SpecsListResult } from '@nexgile/shared/specs'
import { waitForTurnReply } from './tasks'
import { SpecTaskRunController, type SpecRunSessions } from '../../specs/spec-task-runner'
import { getTaskRunner } from './task-runners'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import { setSessionRuntimeHooks } from '../../sessions/session-manager/runtime'
import type { HandlerDeps } from '../handler-deps'
import { readProjectText } from '@nexgile/shared/agent/project-files'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.specs.LIST,
  RPC_CHANNELS.specs.GET,
  RPC_CHANNELS.specs.CREATE,
  RPC_CHANNELS.specs.DELETE,
  RPC_CHANNELS.specs.OPEN_EDITOR,
  RPC_CHANNELS.specs.OPEN_FINDER,
  RPC_CHANNELS.specs.APPROVE_PHASE,
  RPC_CHANNELS.specs.REOPEN_PHASE,
  RPC_CHANNELS.specs.RUN_TASKS,
  RPC_CHANNELS.specs.STOP_TASKS,
  RPC_CHANNELS.specs.SYNC_FILES,
  RPC_CHANNELS.specs.PREPARE_PROPERTY_TESTS,
] as const

/** Most project spec folders watched at once (the oldest watch is dropped beyond this). */
const MAX_SPEC_WATCHERS = 16
const SPECS_CHANGED_DEBOUNCE_MS = 150
/** Linux: Node emulates recursive watches per file inode (see SpecsWatch.rearm). */
const REARM_ON_CHANGE = process.platform === 'linux'

interface SpecsWatch {
  projectRoot: string
  workspaceIds: Set<string>
  watcher: FSWatcher | null
  /** What the watcher is on: the specs folder (recursive), or the nearest existing parent until it exists */
  target: 'specs' | 'nexgile' | 'root' | null
  /** Spec folder names when the watcher was armed (re-armed when they change; Bun's recursive watch misses new folders) */
  folders: string
  debounce: ReturnType<typeof setTimeout> | null
  /**
   * Re-arm on the next change: Node's recursive watch on Linux watches each file's inode, so a
   * file replaced by an atomic write (a temp file renamed over it, as the agent's and the task
   * runner's writes do) is no longer watched until the watcher is re-armed.
   */
  rearm: boolean
}

/** Watches on projects' `.nexgile/specs/` folders, keyed by project root. Shared by all clients. */
const specsWatches = new Map<string, SpecsWatch>()

function specFolderNames(projectRoot: string): string {
  try {
    return readdirSync(getProjectSpecsDir(projectRoot), { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name)
      .sort()
      .join('/')
  } catch {
    return ''
  }
}

/** The workspace's project root for a (client-side) working directory. */
function projectRootFor(workspaceRootPath: string, workingDirectory?: string | null): string {
  // A thin client may pass its local path, which doesn't exist on a remote server
  const effective = workingDirectory && existsSync(workingDirectory) ? workingDirectory : undefined
  return resolveNexgileProjectRoot({ workspaceRootPath, workingDirectory: effective })
}


/** The spec task run controllers of the registered handlers, per workspace (RUN-08 reads them). */
let specTaskControllers: ReadonlyMap<string, SpecTaskRunController> | null = null

/** HND-03: who hears that a spec's `tasks.md` was written by a task run (the desktop's work items). */
const specTasksListeners = new Set<(workspaceId: string, tasksMdPath: string) => void>()

/** HND-03: follow task runs' writes of `tasks.md` (`<projectRoot>/.nexgile/specs/<name>/tasks.md`). Returns the unsubscribe. */
export function onSpecTasksChanged(listener: (workspaceId: string, tasksMdPath: string) => void): () => void {
  specTasksListeners.add(listener)
  return () => {
    specTasksListeners.delete(listener)
  }
}

/** HND-03: `specs:runTasks` in process (set once the handlers are registered). */
let runSpecTasksInProcess: ((workspaceId: string, name: string, input: SpecRunTasksInput) => Promise<SpecRunTasksResult>) | null = null

/** HND-03: runs a spec's task as `specs:runTasks` does (the Work items view's **Start as a spec task**). */
export function startSpecTasks(workspaceId: string, name: string, input: SpecRunTasksInput): Promise<SpecRunTasksResult> {
  if (!runSpecTasksInProcess) return Promise.reject(new Error('Spec tasks do not run on this server'))
  return runSpecTasksInProcess(workspaceId, name, input)
}

/** RUN-08: whether a spec's task run is active in any workspace (the cloud runner is busy while one is). */
export function specTaskRunsActive(): boolean {
  for (const controller of specTaskControllers?.values() ?? []) if (controller.activeRunCount() > 0) return true
  return false
}

export function registerSpecsHandlers(server: RpcServer, deps: HandlerDeps): void {
  const log = deps.platform.logger

  function broadcastChanged(watchOrWorkspaceIds: Iterable<string>, projectRoot: string): void {
    for (const workspaceId of watchOrWorkspaceIds) {
      pushTyped(server, RPC_CHANNELS.specs.CHANGED, { to: 'workspace', workspaceId }, workspaceId, projectRoot)
    }
  }

  function arm(entry: SpecsWatch): void {
    entry.watcher?.close()
    entry.watcher = null
    entry.target = null
    const specsDir = getProjectSpecsDir(entry.projectRoot)
    const nexgileDir = getProjectNexgileDir(entry.projectRoot)
    entry.folders = specFolderNames(entry.projectRoot)
    const onEvent = (filter: string | null) => (_event: string, filename: string | Buffer | null) => {
      // Above the specs folder only its creation matters
      if (filter && filename != null && String(filename) !== filter) return
      if (REARM_ON_CHANGE) entry.rearm = true
      schedule(entry)
    }
    try {
      if (existsSync(specsDir)) {
        try {
          entry.watcher = watch(specsDir, { recursive: true }, onEvent(null))
        } catch {
          entry.watcher = watch(specsDir, onEvent(null))
        }
        entry.target = 'specs'
      } else if (existsSync(nexgileDir)) {
        entry.watcher = watch(nexgileDir, onEvent(NEXGILE_SPECS_DIR_NAME))
        entry.target = 'nexgile'
      } else if (existsSync(entry.projectRoot)) {
        entry.watcher = watch(entry.projectRoot, onEvent(NEXGILE_PROJECT_DIR_NAME))
        entry.target = 'root'
      }
      entry.watcher?.on('error', () => {
        entry.watcher?.close()
        entry.watcher = null
        entry.target = null
      })
      entry.watcher?.unref?.()
    } catch (error) {
      log.warn(`SPECS: could not watch ${specsDir}:`, error)
    }
  }

  function schedule(entry: SpecsWatch): void {
    if (entry.debounce) clearTimeout(entry.debounce)
    entry.debounce = setTimeout(() => {
      entry.debounce = null
      const specsDirExists = existsSync(getProjectSpecsDir(entry.projectRoot))
      if ((entry.target !== 'specs' && specsDirExists) || (entry.target === 'specs' && !specsDirExists)
        || specFolderNames(entry.projectRoot) !== entry.folders || entry.rearm) {
        entry.rearm = false
        arm(entry)
      }
      broadcastChanged(entry.workspaceIds, entry.projectRoot)
    }, SPECS_CHANGED_DEBOUNCE_MS)
  }

  /** Keep `specs:changed` coming for this project root (idempotent). */
  function ensureWatch(projectRoot: string, workspaceId: string): void {
    let entry = specsWatches.get(projectRoot)
    if (entry) {
      entry.workspaceIds.add(workspaceId)
      if (!entry.watcher) arm(entry)
      return
    }
    if (specsWatches.size >= MAX_SPEC_WATCHERS) {
      const [oldestRoot, oldest] = specsWatches.entries().next().value as [string, SpecsWatch]
      oldest.watcher?.close()
      if (oldest.debounce) clearTimeout(oldest.debounce)
      specsWatches.delete(oldestRoot)
    }
    entry = { projectRoot, workspaceIds: new Set([workspaceId]), watcher: null, target: null, folders: '', debounce: null, rearm: false }
    specsWatches.set(projectRoot, entry)
    arm(entry)
  }

  function requireWorkspace(workspaceId: string) {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    return workspace
  }

  // List the specs of the project the working directory belongs to (and watch them)
  server.handle(RPC_CHANNELS.specs.LIST, async (_ctx, workspaceId: string, workingDirectory?: string): Promise<SpecsListResult | null> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) {
      log.error(`SPECS_LIST: Workspace not found: ${workspaceId}`)
      return null
    }
    const projectRoot = projectRootFor(workspace.rootPath, workingDirectory)
    const { listSpecs } = await import('@nexgile/shared/specs')
    ensureWatch(projectRoot, workspaceId)
    return {
      projectRoot,
      specsDir: getProjectSpecsDir(projectRoot),
      isWorkspaceFolder: resolve(projectRoot) === resolve(workspace.rootPath),
      specs: listSpecs(projectRoot),
      ...(workingDirectory && !existsSync(workingDirectory) ? { folderMissing: true } : {}),
    }
  })

  // One spec with its documents' contents
  server.handle(RPC_CHANNELS.specs.GET, async (_ctx, workspaceId: string, name: string, workingDirectory?: string) => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) return null
    const projectRoot = projectRootFor(workspace.rootPath, workingDirectory)
    const { loadSpec } = await import('@nexgile/shared/specs')
    ensureWatch(projectRoot, workspaceId)
    return loadSpec(projectRoot, name)
  })

  // Create a spec folder with the starter documents for its type
  server.handle(RPC_CHANNELS.specs.CREATE, async (_ctx, workspaceId: string, input: CreateSpecInput) => {
    const workspace = requireWorkspace(workspaceId)
    if (input?.type !== 'feature' && input?.type !== 'bugfix') throw new Error(`Invalid spec type: ${String(input?.type)}`)
    const projectRoot = projectRootFor(workspace.rootPath, input.workingDirectory)
    const { createSpec, isSpecFlow } = await import('@nexgile/shared/specs')
    if (input.flow !== undefined && !isSpecFlow(input.flow)) throw new Error(`Invalid spec flow: ${String(input.flow)}`)
    const designLevel = input.designLevel === 'high-level' || input.designLevel === 'low-level' ? input.designLevel : undefined
    const spec = createSpec(projectRoot, input.name ?? '', input.type, { description: input.description, flow: input.flow, designLevel })
    log.info(`SPECS_CREATE: Created ${input.type} spec "${spec.name}" in ${spec.path}`)
    ensureWatch(projectRoot, workspaceId)
    broadcastChanged([workspaceId], projectRoot)
    return spec
  })

  // Delete a spec folder
  server.handle(RPC_CHANNELS.specs.DELETE, async (_ctx, workspaceId: string, name: string, workingDirectory?: string) => {
    const workspace = requireWorkspace(workspaceId)
    const projectRoot = projectRootFor(workspace.rootPath, workingDirectory)
    const { deleteSpec } = await import('@nexgile/shared/specs')
    deleteSpec(projectRoot, name)
    log.info(`SPECS_DELETE: Deleted spec "${name}" in ${projectRoot}`)
    broadcastChanged([workspaceId], projectRoot)
  })

  // Open a spec document (default: its first document) in the default editor
  server.handle(RPC_CHANNELS.specs.OPEN_EDITOR, async (_ctx, workspaceId: string, name: string, kind?: SpecDocKind, workingDirectory?: string) => {
    const workspace = requireWorkspace(workspaceId)
    const { loadSpec } = await import('@nexgile/shared/specs')
    const spec = loadSpec(projectRootFor(workspace.rootPath, workingDirectory), name)
    if (!spec) throw new Error(`Spec not found: ${name}`)
    const doc = spec.docs.find(d => d.kind === kind && d.exists) ?? spec.docs.find(d => d.exists)
    await deps.platform.openPath?.(doc?.path ?? spec.path)
  })

  // Show a spec folder in Finder/Explorer
  server.handle(RPC_CHANNELS.specs.OPEN_FINDER, async (_ctx, workspaceId: string, name: string, workingDirectory?: string) => {
    const workspace = requireWorkspace(workspaceId)
    const { getSpecDir } = await import('@nexgile/shared/specs')
    await deps.platform.showItemInFolder?.(getSpecDir(projectRootFor(workspace.rootPath, workingDirectory), name))
  })

  // Approve the spec's current document (E5-2): unlocks the next one and returns the message
  // that tells the spec's chat what to write next
  server.handle(RPC_CHANNELS.specs.APPROVE_PHASE, async (_ctx, workspaceId: string, name: string, phase: SpecDocKind, workingDirectory?: string): Promise<SpecPhaseApprovalResult> => {
    const workspace = requireWorkspace(workspaceId)
    const projectRoot = projectRootFor(workspace.rootPath, workingDirectory)
    const { approveSpecPhase, buildApprovalMessage, loadSpec } = await import('@nexgile/shared/specs')
    const workflow = approveSpecPhase(projectRoot, name, phase)
    log.info(`SPECS_APPROVE: Approved ${phase} of spec "${name}" in ${projectRoot}`)
    broadcastChanged([workspaceId], projectRoot)
    const specDir = `${NEXGILE_PROJECT_DIR_NAME}/${NEXGILE_SPECS_DIR_NAME}/${name}`
    const message = `${buildApprovalMessage({ specName: name, specDir, state: workflow }, phase)}\n\n[spec:${name}]`
    return { spec: loadSpec(projectRoot, name), message, ...(workflow.sessionId ? { sessionId: workflow.sessionId } : {}) }
  })

  // Reopen an approved document for changes: withdraws its approval and every later one
  server.handle(RPC_CHANNELS.specs.REOPEN_PHASE, async (_ctx, workspaceId: string, name: string, phase: SpecDocKind, workingDirectory?: string) => {
    const workspace = requireWorkspace(workspaceId)
    const projectRoot = projectRootFor(workspace.rootPath, workingDirectory)
    const { reopenSpecPhase, loadSpec } = await import('@nexgile/shared/specs')
    reopenSpecPhase(projectRoot, name, phase)
    log.info(`SPECS_REOPEN: Reopened ${phase} of spec "${name}" in ${projectRoot}`)
    broadcastChanged([workspaceId], projectRoot)
    return loadSpec(projectRoot, name)
  })

  // Spec task runs (E5-7): one controller per workspace on the shared Conductor; it mirrors the
  // run's progress into tasks.md
  const taskRuns = new Map<string, SpecTaskRunController>()
  specTaskControllers = taskRuns
  function taskRunsFor(workspaceId: string, workspaceRoot: string): SpecTaskRunController {
    let controller = taskRuns.get(workspaceId)
    if (!controller) {
      controller = new SpecTaskRunController({
        runner: getTaskRunner(deps, workspaceId),
        sessions: deps.sessionManager as unknown as SpecRunSessions,
        workspaceId,
        workspaceRoot,
        // <projectRoot>/.nexgile/specs/<name>/tasks.md
        onTasksChanged: (_name, tasksMdPath) => {
          broadcastChanged([workspaceId], dirname(dirname(dirname(dirname(tasksMdPath)))))
          for (const listener of [...specTasksListeners]) {
            try {
              listener(workspaceId, tasksMdPath)
            } catch (error) {
              log.warn(`SPECS: a tasks.md listener failed: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
        },
        onTaskStopped: (event) => pushTyped(server, RPC_CHANNELS.specs.TASK_STOPPED, { to: 'workspace', workspaceId }, workspaceId, event),
        // Pre/Post Task Execution hooks (E7-4): follow-ups go to the task's session (hidden, like
        // Agent Stop hook follow-ups); a task without a session gets a new chat
        hooks: {
          sendFollowUp: (sessionId, text) => deps.sessionManager.sendMessage(sessionId, text, [], [], { hidden: true }),
          startAgentSession: ({ hook, prompt, context }) => deps.sessionManager.executePromptAutomation({
            workspaceId,
            workspaceRootPath: workspaceRoot,
            prompt,
            automationName: hook.hook.name,
            automationId: `hook:${hook.scope}:${hook.id}`,
            triggerEvent: 'hook:postTaskExecution',
            ...(context.projectRoot !== workspaceRoot ? { workingDirectory: context.projectRoot } : {}),
            waitForCompletion: false,
          }),
        },
      })
      taskRuns.set(workspaceId, controller)
    }
    return controller
  }

  // spec_checkpoint's Run required tasks / Run all tasks, and its check that a spec's tasks are not running
  setSessionRuntimeHooks({
    specTasks: {
      isRunning: (workspaceId, workspaceRootPath, specName) => taskRunsFor(workspaceId, workspaceRootPath).activeRunId(specName) !== undefined,
      run: async ({ workspaceId, workspaceRootPath, projectRoot, specName, includeOptional }) => {
        const { loadSpec } = await import('@nexgile/shared/specs')
        const spec = loadSpec(projectRoot, specName)
        if (!spec) throw new Error(`Spec not found: ${specName}`)
        const started = await taskRunsFor(workspaceId, workspaceRootPath).run({
          specName: spec.name,
          specDir: spec.path,
          projectRoot,
          includeOptional,
          firstDocFile: spec.type === 'bugfix' ? 'bugfix.md' : 'requirements.md',
        })
        log.info(`spec_checkpoint: Spec "${specName}" run ${started.runId}: ${started.taskIds.length} task(s) in ${started.waves.length} wave(s)`)
        ensureWatch(projectRoot, workspaceId)
        broadcastChanged([workspaceId], projectRoot)
        return started.taskIds.length
          ? `A run of ${started.taskIds.length} task(s) in ${started.waves.length} wave(s) started.`
          : 'Every task is already done: nothing was left to run.'
      },
    },
  })

  // Run one task, or every unfinished task ("Run all Tasks"), of a spec's tasks.md
  async function runTasks(workspaceId: string, name: string, input?: SpecRunTasksInput): Promise<SpecRunTasksResult> {
    const workspace = requireWorkspace(workspaceId)
    const projectRoot = projectRootFor(workspace.rootPath, input?.workingDirectory)
    const { loadSpec } = await import('@nexgile/shared/specs')
    const spec = loadSpec(projectRoot, name)
    if (!spec) throw new Error(`Spec not found: ${name}`)
    const started = await taskRunsFor(workspace.id, workspace.rootPath).run({
      specName: spec.name,
      specDir: spec.path,
      projectRoot,
      taskId: input?.taskId,
      includeOptional: input?.includeOptional,
      firstDocFile: spec.type === 'bugfix' ? 'bugfix.md' : 'requirements.md',
    })
    log.info(`SPECS_RUN_TASKS: Spec "${name}" run ${started.runId}: ${started.taskIds.length} task(s) in ${started.waves.length} wave(s)`)
    ensureWatch(projectRoot, workspaceId)
    broadcastChanged([workspaceId], projectRoot)
    return started
  }
  runSpecTasksInProcess = runTasks
  server.handle(RPC_CHANNELS.specs.RUN_TASKS, async (_ctx, workspaceId: string, name: string, input?: SpecRunTasksInput): Promise<SpecRunTasksResult> => runTasks(workspaceId, name, input))

  // Stop the spec's running tasks (running ones are cancelled, queued ones go back to "to do")
  server.handle(RPC_CHANNELS.specs.STOP_TASKS, async (_ctx, workspaceId: string, name: string, _workingDirectory?: string): Promise<boolean> => {
    const workspace = requireWorkspace(workspaceId)
    return taskRunsFor(workspace.id, workspace.rootPath).stop(name)
  })

  // Sync Files (E5-6, KR-72 / KR-76): a read-only agent turn checks each unfinished task against
  // the code; the tasks it finds implemented are ticked in tasks.md (by the app, not the agent).
  // Runs in the background: the result is pushed as specs:synced.
  server.handle(RPC_CHANNELS.specs.SYNC_FILES, async (_ctx, workspaceId: string, name: string, workingDirectory?: string): Promise<SpecSyncFilesStarted> => {
    const workspace = requireWorkspace(workspaceId)
    const projectRoot = projectRootFor(workspace.rootPath, workingDirectory)
    const { loadSpec, parseTasksMd, buildSyncFilesPrompt, parseSyncFilesReply, applySyncFiles } = await import('@nexgile/shared/specs')
    const spec = loadSpec(projectRoot, name)
    if (!spec) throw new Error(`Spec not found: ${name}`)
    const tasksPath = join(spec.path, 'tasks.md')
    if (!existsSync(tasksPath)) throw new Error(`Spec "${name}" has no tasks.md yet.`)
    const prompt = buildSyncFilesPrompt({
      specName: spec.name,
      specDir: `${NEXGILE_PROJECT_DIR_NAME}/${NEXGILE_SPECS_DIR_NAME}/${spec.name}`,
      parsed: parseTasksMd(readProjectText(tasksPath)),
      firstDocFile: spec.type === 'bugfix' ? 'bugfix.md' : 'requirements.md',
    })
    if (!prompt) return { sessionId: null }

    // Explore mode: the checking agent can read the project but not change it
    const session = await deps.sessionManager.createSession(workspace.id, {
      name: `Sync Files: ${spec.name}`,
      workingDirectory: projectRoot,
      permissionMode: 'safe',
    })
    // The page waits for the answer: at the end of a budget it says so, and nothing goes on by itself (CTL-1)
    deps.sessionManager.setWork?.(session.id, { kind: 'chat', goesOnBy: 'sender' })
    log.info(`SPECS_SYNC_FILES: Checking the tasks of spec "${name}" in session ${session.id}`)
    const push = (result: Omit<SpecSyncFilesResult, 'specName' | 'sessionId'>) =>
      pushTyped(server, RPC_CHANNELS.specs.SYNCED, { to: 'workspace', workspaceId }, workspaceId, { specName: spec.name, sessionId: session.id, ...result })
    void (async () => {
      try {
        const reply = await waitForTurnReply(deps.sessionManager, session.id, () => deps.sessionManager.sendMessage(session.id, prompt, undefined, undefined, { appReadsAnswer: true }), {
          // It may ask to run the project's tests; the page says that the check waits for the person
          asksPerson: () => deps.sessionManager.pendingPermissionAsks(session.id).length > 0,
        })
        // Re-read: the file may have changed while the agent looked at the code
        const markdown = readProjectText(tasksPath)
        const verdict = parseSyncFilesReply(reply, parseTasksMd(markdown))
        if (!verdict) {
          push({ marked: [], partial: [], notes: {}, error: 'The agent did not answer with the list of implemented tasks.' })
          return
        }
        const synced = applySyncFiles(markdown, verdict.done)
        // Written in place (not renamed over), so file watchers keep following it
        if (synced.markdown !== markdown) writeFileSync(tasksPath, synced.markdown, 'utf-8')
        log.info(`SPECS_SYNC_FILES: Spec "${name}": marked ${synced.marked.join(', ') || 'nothing'} as done`)
        broadcastChanged([workspaceId], projectRoot)
        push({ marked: synced.marked, partial: verdict.partial, notes: verdict.notes })
      } catch (error) {
        log.warn(`SPECS_SYNC_FILES: Spec "${name}" failed:`, error)
        push({ marked: [], partial: [], notes: {}, error: error instanceof Error ? error.message : String(error) })
      }
    })()
    return { sessionId: session.id }
  })

  // Property-based tests (E5-9, KR-77): every acceptance criterion of requirements.md (or
  // bugfix.md) becomes a correctness property in properties.md, and the prompt asks the agent to
  // write one property-based test per property with the project's library, run them, and record
  // each result in properties.md (the spec page shows them).
  server.handle(RPC_CHANNELS.specs.PREPARE_PROPERTY_TESTS, async (_ctx, workspaceId: string, name: string, workingDirectory?: string): Promise<SpecPropertyTestsPrepared> => {
    const workspace = requireWorkspace(workspaceId)
    const projectRoot = projectRootFor(workspace.rootPath, workingDirectory)
    const { loadSpec } = await import('@nexgile/shared/specs')
    const { preparePropertyTests } = await import('@nexgile/shared/specs/property-tests')
    const spec = loadSpec(projectRoot, name)
    if (!spec) throw new Error(`Spec not found: ${name}`)
    const plan = preparePropertyTests(spec.path, projectRoot, spec.name)
    log.info(`SPECS_PROPERTY_TESTS: Spec "${name}": ${plan.properties.length} properties with ${plan.framework.library}`)
    broadcastChanged([workspaceId], projectRoot)
    return {
      propertiesFile: `${NEXGILE_PROJECT_DIR_NAME}/${NEXGILE_SPECS_DIR_NAME}/${spec.name}/properties.md`,
      sourceFile: plan.sourceFile,
      count: plan.properties.length,
      library: plan.framework.library,
      language: plan.framework.language,
      installed: plan.framework.installed,
      prompt: plan.prompt,
    }
  })
}
