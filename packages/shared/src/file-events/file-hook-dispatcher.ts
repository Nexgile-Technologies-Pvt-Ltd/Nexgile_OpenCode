/**
 * File hooks (E7-3, KR-86): File Create / File Save / File Delete hook files
 * run when a file under the project root is created, saved or deleted.
 *
 * One dispatcher watches one project root (ProjectFileWatcher) while some hook
 * file (project or global) has a file trigger. For each event it finds the
 * enabled hooks of the matching trigger whose glob matcher matches the file's
 * project-relative path (`findHooksForTrigger`), and runs their actions:
 *
 * - shell: the hook files' runner, in the project root, with NEXGILE_FILE_PATH
 *   and the other NEXGILE_* variables;
 * - agent: a new chat session with the hook's prompt and the file
 *   (`startAgent`, the app's prompt-automation path).
 *
 * Every run is recorded in the hook run history (Hooks panel, Output panel).
 *
 * Loops are avoided: an event for a file a hook just ran on is ignored for a
 * short while (a formatter that rewrites the file it was run on), and while the
 * session an agent action started for that file is still working on it.
 * Files the agent ignore files exclude do not fire hooks.
 */

import { appendHookRunRecord } from '../hooks/storage.ts';
import { createAgentHookRunRecord, createShellHookRunRecord, findHooksForTrigger, runShellHookAction } from '../hooks/runner.ts';
import { HOOK_TRIGGER_LABELS, type HookRunRecord, type HookTrigger, type LoadedHook } from '../hooks/types.ts';
import { ProjectFileWatcher, type ProjectFileEvent, type ProjectFileEventType } from './project-file-watcher.ts';

export const FILE_EVENT_TRIGGERS: Record<ProjectFileEventType, HookTrigger> = {
  create: 'fileCreate',
  save: 'fileSave',
  delete: 'fileDelete',
};

/** After a hook ran on a file, events for that file and hook are ignored this long (ms). */
export const FILE_HOOK_RERUN_COOLDOWN_MS = 2_000;

export interface FileHookAgentRequest {
  hook: LoadedHook;
  trigger: HookTrigger;
  /** Project-relative path, forward slashes. */
  relativePath: string;
  /** The hook's prompt plus the file and what happened to it. */
  prompt: string;
}

export interface FileHookDispatcherOptions {
  projectRoot: string;
  workspaceId?: string;
  /** Where the run history is kept (the workspace folder). */
  workspaceRootPath: string;
  /** Start an agent session for an agent action. */
  startAgent?: (request: FileHookAgentRequest) => Promise<{ sessionId: string }>;
  /** True while a session an agent action started is still working. */
  isSessionBusy?: (sessionId: string) => boolean;
  /** Extra filter (relative path): true skips the file (the agent ignore files). */
  isIgnored?: (relativePath: string) => boolean;
  /** Called after each run (tests, UI refresh). */
  onRun?: (record: HookRunRecord) => void;
  onError?: (error: unknown) => void;
  debounceMs?: number;
}

/**
 * Whether a project root needs watching for file hooks: never since MSH-20.
 * File hooks moved into hooks.json as PostFileCreate / PostFileSave /
 * PostFileDelete, which the session fires for the agent's own file tools
 * (agent/core/hooks-json-runtime.ts); a hook for any change on disk is a
 * FileChanged hook, which the session watches itself. Nothing watches a
 * folder for the older file triggers, so a migrated hook never runs twice.
 */
export function hasFileHooks(_projectRoot: string): boolean {
  return false;
}

/** The prompt an agent action sends: the hook's prompt, then the file and the event. */
export function fileHookAgentPrompt(prompt: string, trigger: HookTrigger, relativePath: string): string {
  const what = trigger === 'fileCreate' ? 'was created' : trigger === 'fileDelete' ? 'was deleted' : 'was saved';
  return `${prompt.trim()}\n\n<file_hook trigger="${trigger}" path="${relativePath.replace(/"/g, '&quot;')}">The file \`${relativePath}\` ${what} (${HOOK_TRIGGER_LABELS[trigger]} hook).</file_hook>`;
}

export class FileHookDispatcher {
  private readonly watcher: ProjectFileWatcher;
  /** `${hookKey}\0${path}` → time the last run on it ended. */
  private readonly lastRunEnded = new Map<string, number>();
  /** `${hookKey}\0${path}` → session an agent action started for it. */
  private readonly agentSessions = new Map<string, string>();
  /** Runs for one root go one after another (a burst of saves does not start N commands at once). */
  private queue: Promise<void> = Promise.resolve();
  private stopped = false;

  constructor(private readonly options: FileHookDispatcherOptions) {
    this.watcher = new ProjectFileWatcher({
      projectRoot: options.projectRoot,
      onEvent: event => this.enqueue(event),
      ...(options.isIgnored ? { isIgnored: options.isIgnored } : {}),
      ...(options.debounceMs !== undefined ? { debounceMs: options.debounceMs } : {}),
      onError: error => options.onError?.(error),
    });
  }

  get projectRoot(): string {
    return this.watcher.projectRoot;
  }

  get isRunning(): boolean {
    return this.watcher.isRunning;
  }

  start(): void {
    this.stopped = false;
    this.watcher.start();
  }

  stop(): void {
    this.stopped = true;
    this.watcher.stop();
  }

  /** Report a file change the caller knows about without waiting for the file system. */
  notify(path: string): void {
    this.watcher.notify(path);
  }

  /** Resolves when every queued run has finished (tests). */
  idle(): Promise<void> {
    return this.queue;
  }

  private enqueue(event: ProjectFileEvent): void {
    this.queue = this.queue.then(() => this.dispatch(event)).catch(error => this.options.onError?.(error));
  }

  /** Run the hooks one event fires. */
  async dispatch(event: ProjectFileEvent): Promise<void> {
    if (this.stopped) return;
    const trigger = FILE_EVENT_TRIGGERS[event.type];
    const projectRoot = this.watcher.projectRoot;
    const hooks = findHooksForTrigger(projectRoot, trigger, { filePath: event.relativePath, projectRoot });
    for (const loaded of hooks) {
      if (this.stopped) return;
      const key = `${loaded.scope}:${loaded.id}\0${event.relativePath}`;
      const ended = this.lastRunEnded.get(key);
      if (ended !== undefined && Date.now() - ended < FILE_HOOK_RERUN_COOLDOWN_MS) continue;
      const agentSession = this.agentSessions.get(key);
      if (agentSession && this.options.isSessionBusy?.(agentSession)) continue;

      const startedAt = Date.now();
      let record: HookRunRecord;
      if (loaded.hook.action.type === 'shell') {
        const result = await runShellHookAction(loaded.hook, {
          projectRoot,
          hookId: loaded.id,
          scope: loaded.scope,
          trigger,
          ...(loaded.entry ? { entry: loaded.entry } : {}),
          filePath: event.path,
          ...(this.options.workspaceId ? { workspaceId: this.options.workspaceId } : {}),
          workspaceRootPath: this.options.workspaceRootPath,
        });
        record = createShellHookRunRecord(loaded, result, { source: 'event', startedAt, trigger, filePath: event.relativePath });
      } else if (this.options.startAgent) {
        try {
          const { sessionId } = await this.options.startAgent({
            hook: loaded,
            trigger,
            relativePath: event.relativePath,
            prompt: fileHookAgentPrompt(loaded.hook.action.prompt, trigger, event.relativePath),
          });
          this.agentSessions.set(key, sessionId);
          record = { ...createAgentHookRunRecord(loaded, { sessionId }, { source: 'event', startedAt, trigger }), filePath: event.relativePath };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          record = { ...createAgentHookRunRecord(loaded, { error: message }, { source: 'event', startedAt, trigger }), filePath: event.relativePath };
        }
      } else {
        continue;
      }
      this.lastRunEnded.set(key, Date.now());
      if (this.lastRunEnded.size > 2_000) this.lastRunEnded.clear();
      try {
        appendHookRunRecord(this.options.workspaceRootPath, record);
      } catch (error) {
        this.options.onError?.(error);
      }
      this.options.onRun?.(record);
    }
  }
}
