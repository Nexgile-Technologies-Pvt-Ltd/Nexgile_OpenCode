/**
 * A project's artifacts (ART-25, #258): what the project page, a thread's pane, the Library and
 * the coordinator's wake (`<project_artifacts>`) list.
 *
 * An artifact belongs to a project when it was made there (its provenance names the project: in a
 * chat of the project, by the coordinator, or by one of its threads), or when one of the project's
 * threads changed it or named it in its report. Artifacts live in the workspace store, never in a
 * thread's worktree, so removing a worktree or resolving a thread keeps them listed.
 *
 * A thread "made or updated" an artifact when the artifact's provenance names the thread, when its
 * latest report names it, or when one of the artifact's versions was written by the thread's
 * session. The coordinator's artifacts belong to the project and to no thread.
 *
 * `indexProjectArtifacts` is pure; `listProjectArtifactsForPrompt` reads the store synchronously
 * (the coordinator builds its wake with it) and skips the version scan.
 */

import { existsSync, readdirSync, readFileSync } from '../utils/guarded-fs.ts';
import { join } from 'path';
import type { ArtifactConfig, ArtifactType } from '@nexgile/core/types';
import { ARTIFACT_CONFIG_FILENAME, getWorkspaceArtifactsPath } from './store.ts';
import { isArtifactId } from './validation.ts';
import type { ThreadRecord } from '../threads/types.ts';

/** How many artifacts the coordinator's wake lists at most, newest change first. */
export const PROJECT_ARTIFACTS_PROMPT_LIMIT = 30;

/** The parts of a thread record the index reads. */
export type ProjectArtifactThread = Pick<ThreadRecord, 'id' | 'title'> & {
  sessionId?: string;
  lastReport?: { report: { artifacts?: Array<{ id: string }> } };
};

/** One artifact of a project, with the threads that made or changed it. */
export interface ProjectArtifactEntry {
  artifact: ArtifactConfig;
  /** The project thread that made it (its provenance), when a thread did. */
  ownerThreadId?: string;
  /** Every project thread that made it, changed it or named it in its report; may be empty. */
  threadIds: string[];
}

/**
 * The project's artifacts, newest change first.
 *
 * @param versionSessions - per artifact id, the sessions that wrote one of its versions (optional:
 *   without it only provenance and reports link an artifact to a thread).
 */
export function indexProjectArtifacts(
  configs: readonly ArtifactConfig[],
  projectId: string,
  threads: readonly ProjectArtifactThread[],
  versionSessions?: ReadonlyMap<string, ReadonlySet<string>>,
): ProjectArtifactEntry[] {
  const threadIds = new Set(threads.map((thread) => thread.id));
  const reportedBy = new Map<string, string[]>();
  for (const thread of threads) {
    for (const reported of thread.lastReport?.report.artifacts ?? []) {
      const list = reportedBy.get(reported.id) ?? [];
      list.push(thread.id);
      reportedBy.set(reported.id, list);
    }
  }
  const entries: ProjectArtifactEntry[] = [];
  for (const artifact of configs) {
    const linked = new Set<string>();
    const owner = artifact.provenance.threadId && threadIds.has(artifact.provenance.threadId) ? artifact.provenance.threadId : undefined;
    if (owner) linked.add(owner);
    for (const id of reportedBy.get(artifact.id) ?? []) linked.add(id);
    const sessions = versionSessions?.get(artifact.id);
    if (sessions) {
      for (const thread of threads) if (thread.sessionId && sessions.has(thread.sessionId)) linked.add(thread.id);
    }
    if (artifact.provenance.projectId !== projectId && linked.size === 0) continue;
    // Thread order: as the project lists its threads.
    const ordered = threads.map((thread) => thread.id).filter((id) => linked.has(id));
    entries.push({ artifact, ...(owner ? { ownerThreadId: owner } : {}), threadIds: ordered });
  }
  return entries.sort((a, b) => b.artifact.updatedAt.localeCompare(a.artifact.updatedAt) || a.artifact.id.localeCompare(b.artifact.id));
}

/** A project's artifacts as the coordinator's wake lists them. */
export interface ProjectArtifactPromptLine {
  id: string;
  name: string;
  type: ArtifactType;
  version: number;
  /** The title of the thread that made it; absent for the coordinator's and the project chats'. */
  ownerThread?: string;
}

function readJsonSync(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf-8'));
  } catch {
    return null;
  }
}

function isConfigLike(value: unknown, id: string): value is ArtifactConfig {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<ArtifactConfig>;
  return v.id === id && typeof v.name === 'string' && typeof v.type === 'string' && typeof v.currentVersion === 'number' && typeof v.updatedAt === 'string' && !!v.provenance;
}

/**
 * The parts of the project's threads the wake needs, read leniently from `threads.json` (only
 * id, title and session): none when it is missing or unreadable.
 */
export function readProjectThreadsSync(projectDir: string): ProjectArtifactThread[] {
  const file = join(projectDir, 'threads', 'threads.json');
  if (!existsSync(file)) return [];
  const raw = readJsonSync(file) as { threads?: unknown } | null;
  if (!raw || !Array.isArray(raw.threads)) return [];
  const threads: ProjectArtifactThread[] = [];
  for (const value of raw.threads) {
    const t = value as { id?: unknown; title?: unknown; sessionId?: unknown; lastReport?: { report?: { artifacts?: unknown } } } | null;
    if (!t || typeof t.id !== 'string' || typeof t.title !== 'string') continue;
    const reported = Array.isArray(t.lastReport?.report?.artifacts)
      ? (t.lastReport!.report!.artifacts as unknown[]).filter((a): a is { id: string } => !!a && typeof (a as { id?: unknown }).id === 'string')
      : [];
    threads.push({
      id: t.id,
      title: t.title,
      ...(typeof t.sessionId === 'string' ? { sessionId: t.sessionId } : {}),
      ...(reported.length ? { lastReport: { report: { artifacts: reported } } } : {}),
    });
  }
  return threads;
}

/**
 * The project's artifacts for the coordinator's wake: at most `limit`, newest change first, with `total` the
 * full count. Synchronous; an unreadable record is skipped.
 *
 * @param projectDir - the project's folder (`{workspace}/projects/{slug}`).
 */
export function listProjectArtifactsForPrompt(
  workspaceRootPath: string,
  projectId: string,
  projectDir: string,
  limit: number = PROJECT_ARTIFACTS_PROMPT_LIMIT,
): { artifacts: ProjectArtifactPromptLine[]; total: number } {
  const root = getWorkspaceArtifactsPath(workspaceRootPath);
  let names: string[];
  try {
    names = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory() && isArtifactId(entry.name)).map((entry) => entry.name);
  } catch {
    return { artifacts: [], total: 0 };
  }
  const configs: ArtifactConfig[] = [];
  for (const id of names) {
    const value = readJsonSync(join(root, id, ARTIFACT_CONFIG_FILENAME));
    if (isConfigLike(value, id)) configs.push(value);
  }
  if (configs.length === 0) return { artifacts: [], total: 0 };
  const threads = readProjectThreadsSync(projectDir);
  const titles = new Map(threads.map((thread) => [thread.id, thread.title]));
  const entries = indexProjectArtifacts(configs, projectId, threads);
  return {
    total: entries.length,
    artifacts: entries.slice(0, Math.max(0, limit)).map(({ artifact, ownerThreadId }) => ({
      id: artifact.id,
      name: artifact.name,
      type: artifact.type,
      version: artifact.currentVersion,
      ...(ownerThreadId && titles.get(ownerThreadId) ? { ownerThread: titles.get(ownerThreadId) } : {}),
    })),
  };
}
