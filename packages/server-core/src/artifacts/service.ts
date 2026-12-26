/**
 * ArtifactService (ART-08, #241): the one way every surface and both agent
 * backends read and write artifacts.
 *
 * - Over the ART-07 store (`@nexgile/shared/artifacts/store`), which runs the
 *   writes to one artifact one after another in this process, so two sessions
 *   updating one version are ordered and the second gets `stale_base`.
 * - Provenance comes from the calling session (`ArtifactSessionFacts`, filled
 *   by the server), never from tool or RPC input.
 * - Nothing holding a credential is stored (ART-23, `secret-check.ts`): create and update
 *   refuse it with `ArtifactSecretError` (problem 'secret'), naming where and never the value.
 * - Every change is pushed once as `artifacts:changed { id, version, change }`
 *   to every window of the workspace, so open views update in place.
 */

import type {
  ArtifactAuthor,
  ArtifactCapability,
  ArtifactChangedEvent,
  ArtifactComment,
  ArtifactChangeKind,
  ArtifactConfig,
  ArtifactCreateRequest,
  ArtifactListFilters,
  ArtifactSavedFrom,
  ArtifactSaveFromChatResult,
  ArtifactType,
  ArtifactVersion,
  ArtifactVersionCheck,
  ArtifactVersionResult,
  MessageAuthor,
} from '@nexgile/core/types';
import {
  ArtifactStoreError,
  applyTextEdits,
  changeArtifactConfig,
  createArtifact,
  deleteArtifact,
  listArtifactConfigs,
  loadArtifactConfig,
  serializeArtifactWrite,
  artifactPaths,
  sha256Of,
  listArtifactVersions,
  patchArtifactConfig,
  readArtifactConfig,
  readArtifactBuiltPage,
  readArtifactVersion,
  restoreArtifactVersion,
  setArtifactPageBuilder,
  updateArtifact,
  writeArtifactBuiltPage,
  type ArtifactTextEdit,
  type ArtifactWriteResult,
  type StoreWriteOptions,
  type CreateArtifactInput,
} from '@nexgile/shared/artifacts/store';
import { isArtifactId, plainTextField } from '@nexgile/shared/artifacts/validation';
import { checkAppSource } from '@nexgile/shared/artifacts/app-source';
import { assertNoNewSecretAfterEdits, assertNoSecretInContent, assertNoSecretInData, assertNoSecretInEdits, assertNoSecretInMeta, describeSecretFindings, findSecretsInContent } from '@nexgile/shared/artifacts/secret-check';
import {
  COMMENTS_PER_ARTIFACT_MAX,
  answerArtifactComments,
  artifactCommentsOf,
  commentsGiven,
  commentsNamed,
  readArtifactComment,
} from '@nexgile/shared/artifacts/comments';
import { randomUUID } from 'node:crypto';
import {
  checkRowWrites,
  readArtifactCollection,
  readArtifactRows,
  writeArtifactRows,
  type ArtifactRowsWritten,
} from '@nexgile/shared/artifacts/rows';
import { findSavedArtifact, savedArtifactDescription, savedArtifactIcon } from '@nexgile/shared/artifacts/save-from-chat';
import { indexProjectArtifacts, readProjectThreadsSync, type ProjectArtifactEntry } from '@nexgile/shared/artifacts/project-artifacts';
import { getProjectPath, loadProject, loadProjectById, loadWorkspaceProjects } from '@nexgile/shared/projects';
import { readThreadsIndex } from '@nexgile/shared/threads';
import { getWorkspaceSessionsPath } from '@nexgile/shared/workspaces';
import { artifactProjectId, artifactsPastRetention, type ArtifactRetentionLinks } from '@nexgile/shared/artifacts/retention';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  ensurePagesMigrated,
  importPageArtifactSync,
  adoptPage,
  loadPageConfig,
  loadPageContent,
  loadWorkspacePages,
  savePageContent,
  speaksPageBridge,
  updatePage,
} from '@nexgile/shared/pages';
import { resolveArtifactProvenance, userArtifactProvenance, type ArtifactSessionFacts } from './provenance';
import { hiddenStatusBoardId } from '../threads/status-board-id';
import { ArtifactAppBuildError, buildAppArtifact, type AppBuildResult } from './app-build';
import { artifactAiCallsToday, artifactAiUsageWithCall, artifactAiUsageWithResult } from '@nexgile/shared/artifacts/ai';
import { createLogger } from '@nexgile/shared/utils';

const log = createLogger('artifacts');

// ART-67: an app version whose built page is missing is built again where it is read
setArtifactPageBuilder(async (source) => {
  const built = await buildAppArtifact(source);
  return built.ok ? built.html : null;
});

/**
 * An app's TSX built into its page before its version is written (ART-67); a build that fails refuses
 * the write with the errors, and the built page is checked for credentials like the source (ART-23).
 */
async function buildAppPage(content: string, id?: string): Promise<Extract<AppBuildResult, { ok: true }>> {
  const built = await buildAppArtifact(content);
  if (!built.ok) throw new ArtifactAppBuildError(built.errors);
  assertNoSecretInContent(built.html, id ? 'update' : 'create', id);
  return built;
}

/**
 * A built page that came with an app from elsewhere (ART-74: a shared `.nexgile-artifact` file).
 * `rebuild` false keeps it as it came; true builds the TSX with this app's kit and keeps the page
 * that came only when that build fails. Either way the page kept is checked for credentials.
 */
export interface ShippedAppPage {
  html: string;
  rebuild: boolean;
}

/** What `create`/`update` did with a shipped page: built here, or kept as it came (and why). */
export type ShippedAppPageOutcome = 'built' | 'kept' | 'kept_build_failed';

async function appPageOf(content: string, id: string | undefined, shipped: ShippedAppPage | undefined): Promise<{ html: string; outcome?: ShippedAppPageOutcome }> {
  // A shipped page that is empty is no page: the TSX is built here, as any write is
  if (!shipped || !shipped.html.trim()) return { html: (await buildAppPage(content, id)).html };
  // The page that came is kept only beside an app's source: empty or not an app module is refused
  // (a page shown with no TSX behind it could never be changed or fixed here)
  const source = checkAppSource(content);
  if (!source.ok) throw new ArtifactStoreError('invalid', `This shared app's code is not an app: ${source.message}`, 'content');
  if (shipped.rebuild) {
    const built = await buildAppArtifact(content);
    if (built.ok) {
      assertNoSecretInContent(built.html, id ? 'update' : 'create', id);
      return { html: built.html, outcome: 'built' };
    }
    log.info(`a shared app did not build with this kit (${built.errors.length} error(s)); keeping the page it came with`);
  }
  assertNoSecretInContent(shipped.html, id ? 'update' : 'create', id);
  return { html: shipped.html, outcome: shipped.rebuild ? 'kept_build_failed' : 'kept' };
}

/** The workspace an artifact call works in. */
export interface ArtifactWorkspace {
  id: string;
  rootPath: string;
}

/** Who is writing: an agent in a session, or the person (optionally from a chat). */
export type ArtifactWriter =
  | { kind: 'agent'; facts: ArtifactSessionFacts }
  | {
      kind: 'user';
      facts?: ArtifactSessionFacts;
      /** Which person, in a workspace that several people share. */
      person?: MessageAuthor;
    };

const personOf = (writer: ArtifactWriter): MessageAuthor | undefined => (writer.kind === 'user' ? writer.person : undefined);

export type ArtifactChangeSink = (workspaceId: string, event: ArtifactChangedEvent) => void;

/** Told when a page's files changed through the service (the config watcher's page.json marker). */
export type ArtifactPageChangeSink = (workspace: ArtifactWorkspace, slug: string) => void;

/** How often retention looks again in one workspace (ART-37): it runs on a list, at most hourly. */
export const ARTIFACT_RETENTION_SWEEP_MS = 60 * 60 * 1000;

/** What still exists in a workspace, read once for a retention sweep (ART-37). */
export function workspaceRetentionLinks(rootPath: string): ArtifactRetentionLinks {
  const projects = new Set<string>();
  const threads = new Set<string>();
  for (const project of loadWorkspaceProjects(rootPath)) {
    projects.add(project.config.id);
    try {
      for (const thread of readThreadsIndex(rootPath, project.config.slug).threads) threads.add(thread.id);
    } catch {
      // A project whose threads cannot be read: its artifacts are kept by the project link anyway.
    }
  }
  const sessions = getWorkspaceSessionsPath(rootPath);
  return {
    // A session id is a folder name: anything path-like counts as still there
    sessionExists: (id) => !/^[\w.-]+$/.test(id) || id === '.' || id === '..' || existsSync(join(sessions, id)),
    threadExists: (id) => threads.has(id),
    projectExists: (id) => projects.has(id),
  };
}

/** Rejects a path-like or malformed id with a clear error before it reaches the disk. */
export function assertArtifactId(id: unknown): asserts id is string {
  if (!isArtifactId(id)) {
    throw new ArtifactStoreError('bad_id', `"${String(id)}" is not an artifact id: ids are lowercase words and digits joined by "-".`);
  }
}

function matches(config: ArtifactConfig, filters: ArtifactListFilters): boolean {
  if (filters.type !== undefined) {
    const types = Array.isArray(filters.type) ? filters.type : [filters.type];
    if (!types.includes(config.type)) return false;
  }
  if (filters.projectId !== undefined && config.provenance.projectId !== filters.projectId) return false;
  if (filters.threadId !== undefined && config.provenance.threadId !== filters.threadId) return false;
  if (filters.sessionId !== undefined && config.provenance.sessionId !== filters.sessionId) return false;
  if (filters.origin !== undefined && config.origin !== filters.origin) return false;
  if (filters.pinned !== undefined && !!config.pinned !== filters.pinned) return false;
  const query = filters.query?.trim().toLowerCase();
  if (query) {
    const haystack = `${config.name}\n${config.description}`.toLowerCase();
    if (!query.split(/\s+/).every((word) => haystack.includes(word))) return false;
  }
  return true;
}

/** `configs` filtered and sorted as `filters` asks. Pure: shared by the RPC and the agent's list tool. */
export function filterArtifacts(configs: readonly ArtifactConfig[], filters: ArtifactListFilters = {}): ArtifactConfig[] {
  const kept = configs.filter((config) => matches(config, filters));
  const sort = filters.sort ?? 'updated';
  return kept.sort((a, b) => {
    if (sort === 'name') return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
    if (sort === 'created') return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id);
    return b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id);
  });
}

/** A copy's name: "<name> copy" while that stays within 4 words, else the same name. */
export function duplicateName(name: string): string {
  const words = name.trim().split(/\s+/);
  return words.length < 4 ? `${name.trim()} copy` : name.trim();
}

export class ArtifactService {
  private sinks = new Set<ArtifactChangeSink>();
  private pageSinks = new Set<ArtifactPageChangeSink>();
  /** The organisation's retention limit (ART-37), read at each sweep; none keeps everything. */
  private retentionDays: () => number | null = () => null;
  private retentionSweptAt = new Map<string, number>();

  /** Sets where the retention limit comes from (the server reads the managed policy). */
  setRetentionSource(source: () => number | null): void {
    this.retentionDays = source;
    this.retentionSweptAt.clear();
  }

  /** The most versions kept per artifact (ART-35 Keep versions); null: the store's own limit. */
  private keepVersions: () => number | null = () => null;

  /** Sets where Keep versions comes from (the server reads Settings → Artifacts). */
  setKeepVersionsSource(source: () => number | null): void {
    this.keepVersions = source;
  }

  private storeOptions(): StoreWriteOptions {
    const max = this.keepVersions();
    return max ? { maxVersions: max } : {};
  }

  /** Adds a listener for page files the service changed (ART-10). Returns a function that removes it. */
  onPageChanged(sink: ArtifactPageChangeSink): () => void {
    this.pageSinks.add(sink);
    return () => this.pageSinks.delete(sink);
  }

  private pageChanged(workspace: ArtifactWorkspace, slug: string): void {
    for (const sink of [...this.pageSinks]) {
      try {
        sink(workspace, slug);
      } catch {
        // A failing listener never stops a write.
      }
    }
  }

  /**
   * Keeps a page's artifact in step with its page files (ART-10): gives a page
   * with no record one (version 1 = index.html), writes the next version when
   * index.html changed, and follows a rename. Called after every page write
   * (page tools, pages RPC) and before a list. A page that is gone pushes
   * `deleted` when it had a record. Returns the record, or null.
   */
  async syncPage(workspace: ArtifactWorkspace, slug: string, writer: ArtifactWriter = { kind: 'user' }): Promise<ArtifactConfig | null> {
    if (!isArtifactId(slug)) return null;
    ensurePagesMigrated(workspace.rootPath);
    const folder = artifactPaths(workspace.rootPath, slug).folder;
    const page = loadPageConfig(workspace.rootPath, slug);
    if (!page) return null;

    const existing = await loadArtifactConfig(workspace.rootPath, slug);
    if (!existing) {
      const created = await serializeArtifactWrite(folder, async () => {
        if (await loadArtifactConfig(workspace.rootPath, slug)) return null;
        // A page made through the page tools or the Pages screen: where it came from is the writer's.
        const origin = writer.facts
          ? { ...resolveArtifactProvenance(writer.facts, writer.kind), changeNote: undefined }
          : undefined;
        importPageArtifactSync(workspace.rootPath, page, loadPageContent(workspace.rootPath, slug) ?? '', origin);
        return readArtifactConfig(workspace.rootPath, slug);
      });
      if (created) this.emit(workspace.id, slug, created.currentVersion, 'created', created);
      return created ?? (await loadArtifactConfig(workspace.rootPath, slug));
    }

    let config = existing;
    if (config.name !== page.name.trim()) {
      config = await changeArtifactConfig(workspace.rootPath, slug, (c) => ({ ...c, name: page.name.trim(), updatedAt: new Date().toISOString() }));
      this.emit(workspace.id, slug, config.currentVersion, 'renamed', config);
    }
    const content = loadPageContent(workspace.rootPath, slug);
    if (content !== null) {
      const current = await readArtifactVersion(workspace.rootPath, slug).catch(() => null);
      if (!current || current.version.digest !== sha256Of(content)) {
        const written = await updateArtifact(workspace.rootPath, slug, {
          base: config.currentVersion,
          content,
          author: writer.kind,
          sessionId: writer.facts?.sessionId || undefined,
          turnId: writer.facts?.turnId || undefined,
          changeNote: 'Page content changed',
        }, this.storeOptions());
        config = written.config;
        this.emit(workspace.id, slug, written.version.n, 'updated', config);
      }
    }
    return config;
  }

  /** After a page was deleted through the pages tools or RPC: its artifact went with its folder. */
  pageDeleted(workspace: ArtifactWorkspace, slug: string, version = 0): void {
    this.emit(workspace.id, slug, version, 'deleted');
  }

  /** Gives every page of the workspace its record and current version (ART-10). */
  private async syncPages(workspace: ArtifactWorkspace): Promise<void> {
    ensurePagesMigrated(workspace.rootPath);
    for (const page of loadWorkspacePages(workspace.rootPath)) {
      await this.syncPage(workspace, page.config.slug).catch(() => null);
    }
  }

  /**
   * A page's index.html follows its artifact's current version (the page view, refresh and thumbnails read it).
   * Only html artifacts have a page record (ART-10 pages); an app has none, so its TSX never lands in index.html.
   * An html artifact made here whose code asks the app for something (a source, a script, live data) gets its
   * record here: without one nobody answers it, and its buttons do nothing. One that was sent here gets none.
   */
  private async pageFollows(workspace: ArtifactWorkspace, id: string): Promise<void> {
    const current = await readArtifactVersion(workspace.rootPath, id);
    if (!loadPageConfig(workspace.rootPath, id)) {
      const { type, origin, name, description, provenance } = current.config;
      // Not an app either: it never has a page record (see above).
      if (type !== 'html' || origin === 'imported' || !speaksPageBridge(current.content)) return;
      adoptPage(workspace.rootPath, id, { name, description, projectId: provenance.projectId, content: current.content });
      this.pageChanged(workspace, id);
      return;
    }
    if (loadPageContent(workspace.rootPath, id) === current.content) return;
    savePageContent(workspace.rootPath, id, current.content);
    this.pageChanged(workspace, id);
  }

  /** Adds a listener for every change (the RPC push). Returns a function that removes it. */
  onChanged(sink: ArtifactChangeSink): () => void {
    this.sinks.add(sink);
    return () => this.sinks.delete(sink);
  }

  private emit(workspaceId: string, id: string, version: number, change: ArtifactChangeKind, artifact?: ArtifactConfig): void {
    const event: ArtifactChangedEvent = { id, version, change, ...(artifact ? { artifact } : {}) };
    for (const sink of [...this.sinks]) {
      try {
        sink(workspaceId, event);
      } catch {
        // A failing listener never stops a write.
      }
    }
  }

  async list(workspace: ArtifactWorkspace, filters: ArtifactListFilters = {}): Promise<ArtifactConfig[]> {
    await this.syncPages(workspace);
    await this.sweepRetention(workspace);
    return filterArtifacts(await listArtifactConfigs(workspace.rootPath), filters);
  }

  /** Runs retention when a limit is set and the workspace was not swept within the hour. */
  private async sweepRetention(workspace: ArtifactWorkspace, now = Date.now()): Promise<void> {
    let days: number | null;
    try {
      days = this.retentionDays();
    } catch {
      days = null;
    }
    if (days === null) return;
    const last = this.retentionSweptAt.get(workspace.rootPath);
    if (last !== undefined && now - last < ARTIFACT_RETENTION_SWEEP_MS) return;
    this.retentionSweptAt.set(workspace.rootPath, now);
    await this.applyRetention(workspace, days, now).catch(() => []);
  }

  /**
   * ART-37: removes the artifacts older than `retentionDays` that nothing links (no live chat
   * card, thread report, project Library, owner chat or thread, and not pinned). Returns their ids.
   */
  async applyRetention(workspace: ArtifactWorkspace, retentionDays: number, now = Date.now()): Promise<string[]> {
    const configs = await listArtifactConfigs(workspace.rootPath);
    const removed: string[] = [];
    for (const config of artifactsPastRetention(configs, retentionDays, now, workspaceRetentionLinks(workspace.rootPath))) {
      try {
        await this.delete(workspace, config.id);
        removed.push(config.id);
      } catch {
        // One that cannot be removed now is tried again at the next sweep.
      }
    }
    return removed;
  }

  /**
   * ART-25: a project's artifacts (made in it, or changed or reported by its threads), each with
   * the threads that made or changed it, newest change first. A project by id or slug; none when
   * there is no such project.
   */
  async listForProject(workspace: ArtifactWorkspace, project: string): Promise<ProjectArtifactEntry[]> {
    const loaded = loadProjectById(workspace.rootPath, project) ?? loadProject(workspace.rootPath, project);
    if (!loaded) return [];
    const configs = await this.list(workspace);
    let threads: ReturnType<typeof readThreadsIndex>['threads'] = [];
    try {
      threads = readThreadsIndex(workspace.rootPath, loaded.config.slug).threads;
    } catch {
      threads = [];
    }
    // Which sessions wrote each artifact's versions: a thread that changed an artifact made elsewhere.
    const threadSessions = new Set(threads.map((thread) => thread.sessionId).filter((id): id is string => !!id));
    const versionSessions = new Map<string, Set<string>>();
    if (threadSessions.size > 0) {
      await Promise.all(configs.map(async (config) => {
        const versions = await listArtifactVersions(workspace.rootPath, config.id).catch(() => []);
        const sessions = new Set(versions.map((version) => version.sessionId).filter((id): id is string => !!id && threadSessions.has(id)));
        if (sessions.size) versionSessions.set(config.id, sessions);
      }));
    }
    // ART-47: a status board turned off in the project's settings is left out of the project.
    const hidden = hiddenStatusBoardId(workspace.rootPath, loaded.config);
    const entries = indexProjectArtifacts(configs, loaded.config.id, threads, versionSessions);
    return hidden ? entries.filter((entry) => entry.artifact.id !== hidden) : entries;
  }

  /**
   * The titles of the threads of `projectIds` (ids or slugs), by project id then thread id: what
   * the gallery's list view names an artifact's owner thread with (ART-27). Read leniently; an
   * unknown project or an unreadable threads file gives none.
   */
  async threadTitles(workspace: ArtifactWorkspace, projectIds: readonly string[]): Promise<Record<string, Record<string, string>>> {
    const out: Record<string, Record<string, string>> = {};
    for (const project of new Set(projectIds)) {
      const loaded = loadProjectById(workspace.rootPath, project) ?? loadProject(workspace.rootPath, project);
      if (!loaded) continue;
      const titles: Record<string, string> = {};
      for (const thread of readProjectThreadsSync(getProjectPath(workspace.rootPath, loaded.config.slug))) titles[thread.id] = thread.title;
      out[loaded.config.id] = titles;
    }
    return out;
  }

  async get(workspace: ArtifactWorkspace, id: string): Promise<ArtifactConfig | null> {
    assertArtifactId(id);
    ensurePagesMigrated(workspace.rootPath);
    try {
      return await readArtifactConfig(workspace.rootPath, id);
    } catch (error) {
      if (error instanceof ArtifactStoreError && error.problem === 'not_found') return null;
      throw error;
    }
  }

  /** Version `n` (the current one when left out) with its content, or `{ error: 'unreadable' }` when its files are gone. */
  async getVersion(workspace: ArtifactWorkspace, id: string, n?: number): Promise<ArtifactVersionResult> {
    assertArtifactId(id);
    try {
      return await readArtifactVersion(workspace.rootPath, id, n);
    } catch (error) {
      if (error instanceof ArtifactStoreError && error.problem === 'version_unreadable') {
        const config = await readArtifactConfig(workspace.rootPath, id);
        return { error: 'unreadable', config, version: n ?? config.currentVersion };
      }
      throw error;
    }
  }

  async listVersions(workspace: ArtifactWorkspace, id: string): Promise<ArtifactVersion[]> {
    assertArtifactId(id);
    return listArtifactVersions(workspace.rootPath, id);
  }

  /** Makes an artifact. Provenance comes from `writer`, never from `input`. */
  async create(
    workspace: ArtifactWorkspace,
    input: Omit<ArtifactCreateRequest, 'sessionId'> & { savedFrom?: ArtifactSavedFrom; changeNote?: string; check?: ArtifactVersionCheck; shippedPage?: ShippedAppPage },
    writer: ArtifactWriter,
  ): Promise<ArtifactWriteResult & { shippedPage?: ShippedAppPageOutcome }> {
    // The name and description are plain text: "Ember &amp; Oak" written out of HTML habit is "Ember & Oak"
    input = {
      ...input,
      ...(typeof input.name === 'string' ? { name: plainTextField(input.name) } : {}),
      ...(typeof input.description === 'string' ? { description: plainTextField(input.description) } : {}),
      ...(typeof input.changeNote === 'string' ? { changeNote: plainTextField(input.changeNote) } : {}),
    };
    // ART-23: nothing is stored while it holds a credential (any surface: agent or person),
    // the name and description included: lists, cards and shares show them
    assertNoSecretInMeta(input, 'create');
    assertNoSecretInContent(input.content, 'create');
    const built = input.type === 'app' ? await appPageOf(input.content, undefined, input.shippedPage) : null;
    const { provenance, owner } = writer.facts
      ? resolveArtifactProvenance(writer.facts, writer.kind)
      : userArtifactProvenance();
    const person = personOf(writer);
    const storeInput: CreateArtifactInput = {
      type: input.type,
      name: input.name,
      description: input.description,
      icon: input.icon,
      ...(input.language ? { language: input.language } : {}),
      content: input.content,
      provenance: person ? { ...provenance, person } : provenance,
      owner,
      origin: input.origin ?? 'local',
      ...(input.importedFrom ? { importedFrom: input.importedFrom } : {}),
      ...(input.savedFrom ? { savedFrom: input.savedFrom } : {}),
      ...(input.changeNote ? { changeNote: input.changeNote } : {}),
      ...(input.check ? { check: input.check } : {}),
      author: writer.kind,
      ...(person ? { person } : {}),
    };
    const written = await createArtifact(workspace.rootPath, storeInput);
    if (built) await writeArtifactBuiltPage(workspace.rootPath, written.config.id, written.version.n, built.html);
    this.emit(workspace.id, written.config.id, written.version.n, 'created', written.config);
    await this.pageFollows(workspace, written.config.id);
    return built?.outcome ? { ...written, shippedPage: built.outcome } : written;
  }

  /**
   * Save as artifact (ART-31): the first save of an answer or block makes the artifact; saving the
   * same one again writes its next version (and takes the new name when the person changed it).
   */
  async saveFromChat(
    workspace: ArtifactWorkspace,
    input: { savedFrom: ArtifactSavedFrom; type: ArtifactType; name: string; content: string },
    writer: ArtifactWriter,
  ): Promise<ArtifactSaveFromChatResult> {
    const existing = findSavedArtifact(await listArtifactConfigs(workspace.rootPath), input.savedFrom);
    if (existing) {
      if (input.name.trim() && input.name.trim() !== existing.name) await this.rename(workspace, existing.id, input.name.trim());
      const written = await this.update(
        workspace,
        existing.id,
        { base: existing.currentVersion, content: input.content, changeNote: 'Saved again from the chat' },
        writer,
      );
      return { config: written.config, version: written.version.n, created: false };
    }
    const fromBlock = !!input.savedFrom.block;
    const written = await this.create(
      workspace,
      {
        type: input.type,
        name: input.name,
        description: savedArtifactDescription(input.type, fromBlock),
        icon: savedArtifactIcon(input.type),
        content: input.content,
        savedFrom: input.savedFrom,
        changeNote: fromBlock ? 'Saved from a block in the chat' : 'Saved from an answer in the chat',
      },
      writer,
    );
    return { config: written.config, version: written.version.n, created: true };
  }

  /**
   * Writes the next version: whole `content` or `edits` against `base`. Refused with `stale_base` when `base` is not current.
   * `fold` (the agent's tools): a later write of the same agent turn replaces its version instead (`updateArtifact`).
   */
  async update(
    workspace: ArtifactWorkspace,
    id: string,
    input: { base: number; content?: string; edits?: readonly ArtifactTextEdit[]; changeNote?: string; check?: ArtifactVersionCheck; shippedPage?: ShippedAppPage; fold?: boolean; baseDigest?: string },
    writer: ArtifactWriter,
  ): Promise<ArtifactWriteResult & { shippedPage?: ShippedAppPageOutcome }> {
    assertArtifactId(id);
    // ART-23: the whole new version, or each edit's new text, before the store is touched
    if (input.content !== undefined) assertNoSecretInContent(input.content, 'update', id);
    let next = input.content;
    if (input.edits !== undefined) {
      assertNoSecretInEdits(input.edits, id);
      // Two edits, or an edit and the base, can put a key together that no one edit holds
      const base = await readArtifactVersion(workspace.rootPath, id, input.base).catch(() => null);
      const applied = base && Array.isArray(input.edits) ? applyTextEdits(base.content, input.edits) : null;
      if (base && applied?.ok) {
        assertNoNewSecretAfterEdits(base.content, applied.content, id);
        next = applied.content;
      }
    }
    // ART-67: an app's next version is built first; edits that do not apply are left for the store to refuse
    const config = next !== undefined ? await readArtifactConfig(workspace.rootPath, id).catch(() => null) : null;
    const built = config?.type === 'app' && next !== undefined && input.base === config.currentVersion ? await appPageOf(next, id, input.shippedPage) : null;
    const written = await updateArtifact(workspace.rootPath, id, {
      base: input.base,
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.edits !== undefined ? { edits: input.edits } : {}),
      author: writer.kind,
      person: personOf(writer),
      sessionId: writer.facts?.sessionId || undefined,
      turnId: writer.facts?.turnId || undefined,
      changeNote: typeof input.changeNote === 'string' ? plainTextField(input.changeNote) : input.changeNote,
      ...(input.check ? { check: input.check } : {}),
      ...(input.fold && writer.kind === 'agent' ? { fold: true } : {}),
      ...(input.baseDigest !== undefined ? { baseDigest: input.baseDigest } : {}),
    }, this.storeOptions());
    if (built) await writeArtifactBuiltPage(workspace.rootPath, id, written.version.n, built.html);
    this.emit(workspace.id, id, written.version.n, 'updated', written.config);
    await this.pageFollows(workspace, id);
    return built?.outcome ? { ...written, shippedPage: built.outcome } : written;
  }

  /** Restore: a new version equal to version `n`. Restoring the current version changes nothing. */
  async restoreVersion(
    workspace: ArtifactWorkspace,
    id: string,
    n: number,
    writer: ArtifactWriter = { kind: 'user' },
    base?: number,
  ): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const written = await restoreArtifactVersion(workspace.rootPath, id, n, {
      author: writer.kind,
      person: personOf(writer),
      sessionId: writer.facts?.sessionId || undefined,
      turnId: writer.facts?.turnId || undefined,
      ...(base !== undefined ? { base } : {}),
    }, this.storeOptions());
    if (written.restored) {
      // ART-67: the restored version's page is the one it was built into (or is built again when read)
      if (written.config.type === 'app') await this.copyBuiltPage(workspace, id, n, id, written.version.n);
      this.emit(workspace.id, id, written.version.n, 'updated', written.config);
      await this.pageFollows(workspace, id);
    }
    return written.config;
  }

  async rename(workspace: ArtifactWorkspace, id: string, name: string): Promise<ArtifactConfig> {
    assertArtifactId(id);
    if (typeof name === 'string') name = plainTextField(name);
    assertNoSecretInMeta({ name }, 'rename', id);
    const config = await patchArtifactConfig(workspace.rootPath, id, { name });
    this.emit(workspace.id, id, config.currentVersion, 'renamed', config);
    if (loadPageConfig(workspace.rootPath, id)) {
      updatePage(workspace.rootPath, id, { name: config.name });
      this.pageChanged(workspace, id);
    }
    return config;
  }

  /**
   * The person's answer to one of a page's capabilities (ART-45): Allow, Don't allow, or Reset
   * (asked again at the next use). Writes no version and leaves `updatedAt` alone.
   */
  async setCapabilityGrant(
    workspace: ArtifactWorkspace,
    id: string,
    capability: ArtifactCapability,
    decision: 'allow' | 'deny' | 'reset',
    now: () => string = () => new Date().toISOString(),
  ): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const config = await changeArtifactConfig(workspace.rootPath, id, (current) => {
      const grants = { ...(current.capabilityGrants ?? {}) };
      if (decision === 'reset') delete grants[capability];
      else grants[capability] = { allowed: decision === 'allow', at: now() };
      const next = { ...current };
      if (Object.keys(grants).length > 0) next.capabilityGrants = grants;
      else delete next.capabilityGrants;
      return next;
    });
    this.emit(workspace.id, id, config.currentVersion, 'permissions', config);
    return config;
  }

  /**
   * ART-76: counts one `ai` call of the page for today, or refuses it (false, nothing counted) when
   * today already holds `perDay` calls. No push: the call's result is (`recordAiCall`).
   */
  async reserveAiCall(workspace: ArtifactWorkspace, id: string, perDay: number, now: () => Date = () => new Date()): Promise<boolean> {
    assertArtifactId(id);
    let taken = false;
    await changeArtifactConfig(workspace.rootPath, id, (current) => {
      if (artifactAiCallsToday(current.aiUsage, now()) >= perDay) return current;
      taken = true;
      return { ...current, aiUsage: artifactAiUsageWithCall(current.aiUsage, now()) };
    });
    return taken;
  }

  /** ART-76: one finished `ai` call's tokens, kept with the artifact and shown in its Permissions tab. */
  async recordAiCall(
    workspace: ArtifactWorkspace,
    id: string,
    result: { ok: boolean; inputTokens?: number; outputTokens?: number },
    now: () => Date = () => new Date(),
  ): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const at = now();
    const config = await changeArtifactConfig(workspace.rootPath, id, (current) => ({
      ...current,
      aiUsage: artifactAiUsageWithResult(current.aiUsage, { ...result, at: at.toISOString() }, at),
    }));
    this.emit(workspace.id, id, config.currentVersion, 'permissions', config);
    return config;
  }

  // ------------------------------------------------------------------
  // Comments (ART-40): kept in the record; no version is written.
  // ------------------------------------------------------------------

  /**
   * Adds the person's comment on version `input.version` (one of its versions). Its words go
   * through the ART-23 secret check first: a comment holding a key is refused and nothing is kept.
   */
  async addComment(
    workspace: ArtifactWorkspace,
    id: string,
    input: Omit<ArtifactComment, 'id' | 'createdAt' | 'sentAt' | 'sentTo' | 'resolvedBy' | 'leftOpenBy'>,
    options: { newId?: () => string; now?: () => string } = {},
  ): Promise<{ config: ArtifactConfig; comment: ArtifactComment }> {
    assertArtifactId(id);
    const findings = findSecretsInContent(input.text);
    if (findings.length > 0) {
      throw new ArtifactStoreError(
        'secret',
        `Refused: the comment holds what looks like ${describeSecretFindings(findings).replace(/ in the content(, line \d+)?/g, '')}. Comments go to an agent and stay with the artifact, so they never hold a credential. Nothing was saved. Leave the value out, or write a placeholder such as <API_KEY>.`,
        'content',
      );
    }
    const comment: ArtifactComment = {
      id: options.newId?.() ?? randomUUID(),
      version: input.version,
      createdAt: options.now?.() ?? new Date().toISOString(),
      ...(input.person ? { person: input.person } : {}),
      text: input.text,
      target: input.target,
      ...(input.at ? { at: input.at } : {}),
    };
    const config = await changeArtifactConfig(workspace.rootPath, id, (current) => {
      if (input.version < 1 || input.version > current.currentVersion) {
        throw new ArtifactStoreError('no_such_version', `"${current.name}" has no version ${input.version}.`);
      }
      const comments = current.comments ?? [];
      if (artifactCommentsOf(current).length >= COMMENTS_PER_ARTIFACT_MAX) {
        throw new Error(`"${current.name}" holds ${COMMENTS_PER_ARTIFACT_MAX} comments, the most one artifact keeps. Delete some first.`);
      }
      return { ...current, comments: [...comments, comment] };
    });
    this.emit(workspace.id, id, config.currentVersion, 'comments', config);
    return { config, comment };
  }

  /** Deletes the person's comment. One already sent stays in the conversation it went to. */
  async deleteComment(workspace: ArtifactWorkspace, id: string, commentId: string): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const config = await changeArtifactConfig(workspace.rootPath, id, (current) => {
      const comments = current.comments ?? [];
      const next = comments.filter((entry) => readArtifactComment(entry)?.id !== commentId);
      if (next.length === comments.length) throw new Error('That comment is no longer there.');
      const changed: ArtifactConfig = { ...current, comments: next };
      if (next.length === 0) delete changed.comments;
      return changed;
    });
    this.emit(workspace.id, id, config.currentVersion, 'comments', config);
    return config;
  }

  /** Marks comments `ids` sent to `sentTo` at `at`; one sent already keeps its time. */
  async markCommentsSent(
    workspace: ArtifactWorkspace,
    id: string,
    ids: readonly string[],
    sentTo: NonNullable<ArtifactComment['sentTo']>,
    at: string = new Date().toISOString(),
  ): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const sending = new Set(ids);
    const config = await changeArtifactConfig(workspace.rootPath, id, (current) => ({
      ...current,
      comments: (current.comments ?? []).map((entry) => {
        const comment = readArtifactComment(entry);
        return comment && sending.has(comment.id) && comment.sentAt === undefined ? { ...(entry as Record<string, unknown>), sentAt: at, sentTo } : entry;
      }),
    }));
    this.emit(workspace.id, id, config.currentVersion, 'comments', config);
    return config;
  }

  /** The chat made for the artifact's comments (ART-40): it may change the artifact. */
  async setCommentsChat(workspace: ArtifactWorkspace, id: string, sessionId: string, now: () => string = () => new Date().toISOString()): Promise<ArtifactConfig> {
    assertArtifactId(id);
    return changeArtifactConfig(workspace.rootPath, id, (current) => ({ ...current, commentsChat: { sessionId, createdAt: now() } }));
  }

  /**
   * After session `sessionId` wrote version `n` (an agent's version): the comments sent to it and
   * given to it (their reference is in `conversation`, what it was sent) are answered by `n`, or
   * left open when `unanswered` names them. Returns what changed; nothing is written when nothing does.
   */
  async answerComments(
    workspace: ArtifactWorkspace,
    id: string,
    n: number,
    sessionId: string,
    conversation: string,
    unanswered?: readonly string[],
  ): Promise<{ resolved: string[]; leftOpen: string[] }> {
    assertArtifactId(id);
    const current = await readArtifactConfig(workspace.rootPath, id);
    const waiting = artifactCommentsOf(current).filter((comment) => comment.sentTo?.sessionId === sessionId && comment.sentAt !== undefined);
    if (waiting.length === 0) return { resolved: [], leftOpen: [] };
    let outcome = { resolved: [] as string[], leftOpen: [] as string[] };
    const config = await changeArtifactConfig(workspace.rootPath, id, (latest) => {
      const comments = artifactCommentsOf(latest);
      const answered = answerArtifactComments(latest.comments ?? [], n, sessionId, commentsGiven(comments, conversation), commentsNamed(comments, unanswered));
      outcome = { resolved: answered.resolved, leftOpen: answered.leftOpen };
      return { ...latest, comments: answered.comments };
    });
    if (outcome.resolved.length > 0 || outcome.leftOpen.length > 0) this.emit(workspace.id, id, config.currentVersion, 'comments', config);
    return outcome;
  }

  /** The person watches the artifact, or stops (ART-40). */
  /**
   * Changes the record (no version) and tells open views: Send a copy's share id, an import's
   * share details, a claude.ai publication (ART-41). `change` gets the record as it is now.
   */
  async changeRecord(
    workspace: ArtifactWorkspace,
    id: string,
    change: (config: ArtifactConfig) => ArtifactConfig,
    kind: ArtifactChangeKind = 'renamed',
  ): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const config = await changeArtifactConfig(workspace.rootPath, id, change);
    this.emit(workspace.id, id, config.currentVersion, kind, config);
    return config;
  }

  async setWatched(workspace: ArtifactWorkspace, id: string, watched: boolean): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const config = await changeArtifactConfig(workspace.rootPath, id, (current) => {
      const next = { ...current };
      if (watched) next.watched = true;
      else delete next.watched;
      return next;
    });
    this.emit(workspace.id, id, config.currentVersion, 'comments', config);
    return config;
  }

  async pin(workspace: ArtifactWorkspace, id: string, pinned: boolean): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const config = await patchArtifactConfig(workspace.rootPath, id, { pinned });
    this.emit(workspace.id, id, config.currentVersion, 'pinned', config);
    return config;
  }

  /** A new artifact holding the current version's content, made by the person. */
  async duplicate(workspace: ArtifactWorkspace, id: string, person?: MessageAuthor): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const current = await readArtifactVersion(workspace.rootPath, id);
    const source = current.config;
    const { person: _maker, ...provenance } = source.provenance;
    const written = await createArtifact(workspace.rootPath, {
      type: source.type,
      name: duplicateName(source.name),
      description: source.description,
      icon: source.icon,
      ...(source.language ? { language: source.language } : {}),
      content: current.content,
      provenance: { ...provenance, createdBy: 'user', ...(person ? { person } : {}) },
      owner: { kind: 'user' },
      origin: source.origin,
      ...(source.importedFrom ? { importedFrom: source.importedFrom } : {}),
      author: 'user',
      ...(person ? { person } : {}),
      changeNote: `Copy of "${source.name}" version ${current.version.n}`,
    });
    if (source.type === 'app') await this.copyBuiltPage(workspace, id, current.version.n, written.config.id, 1);
    this.emit(workspace.id, written.config.id, 1, 'created', written.config);
    await this.pageFollows(workspace, written.config.id);
    return written.config;
  }

  /** Keeps the built page of one app version as another's (restore, duplicate); a missing one is built when read. */
  private async copyBuiltPage(workspace: ArtifactWorkspace, fromId: string, fromN: number, toId: string, toN: number): Promise<void> {
    const html = await readArtifactBuiltPage(workspace.rootPath, fromId, fromN);
    if (html !== null) await writeArtifactBuiltPage(workspace.rootPath, toId, toN, html).catch(() => undefined);
  }

  /** Tells open views and cards that version `version`'s check now says what the agent's passes left (`check.left`). */
  notifyChecked(workspace: ArtifactWorkspace, id: string, version: number): void {
    this.emit(workspace.id, id, version, 'checked');
  }

  /** Tells open views an html or data artifact's live data changed (write_artifact_data); no new version. */
  notifyData(workspace: ArtifactWorkspace, config: ArtifactConfig): void {
    this.emit(workspace.id, config.id, config.currentVersion, 'data', config);
  }

  /** The rows a page keeps (ART-46): one collection, or every collection when none is named. */
  async readRows(workspace: ArtifactWorkspace, id: string, collection?: string) {
    assertArtifactId(id);
    await readArtifactConfig(workspace.rootPath, id);
    if (collection !== undefined) {
      const read = await readArtifactCollection(workspace.rootPath, id, collection);
      return { rev: read.rev, collections: [{ name: collection, rows: read.rows }] };
    }
    return readArtifactRows(workspace.rootPath, id);
  }

  /**
   * Writes a batch of rows (ART-46), all or none, by the person (the page) or the agent. Makes no
   * version; every open view is told at once (change 'rows'). Nothing holding a credential is
   * stored (ART-23).
   */
  async writeRows(workspace: ArtifactWorkspace, id: string, writes: unknown, by: ArtifactAuthor): Promise<ArtifactRowsWritten> {
    assertArtifactId(id);
    const checked = checkRowWrites(writes);
    assertNoSecretInData(checked.map((write) => ('data' in write ? write.data : null)), id);
    const written = await writeArtifactRows(workspace.rootPath, id, checked, by);
    if (written.collections.length > 0) {
      const config = await readArtifactConfig(workspace.rootPath, id);
      const event: ArtifactChangedEvent = {
        id,
        version: config.currentVersion,
        change: 'rows',
        artifact: config,
        rows: { collections: written.collections, rev: written.rev, by },
      };
      for (const sink of [...this.sinks]) {
        try {
          sink(workspace.id, event);
        } catch {
          // A failing listener never stops a write.
        }
      }
    }
    return written;
  }

  /**
   * ART-37: a project is being deleted. Its artifacts (made in it, or owned by its project chat or
   * threads) are deleted with it, or kept and marked "Project deleted" (the default). Returns how
   * many. Artifacts made elsewhere that its threads only changed are left alone.
   */
  async projectDeleted(workspace: ArtifactWorkspace, project: { id: string; name: string }, choice: 'keep' | 'delete'): Promise<number> {
    const configs = (await listArtifactConfigs(workspace.rootPath)).filter((config) => artifactProjectId(config) === project.id);
    const at = new Date().toISOString();
    let count = 0;
    for (const config of configs) {
      try {
        if (choice === 'delete') {
          await this.delete(workspace, config.id);
        } else {
          const next = await changeArtifactConfig(workspace.rootPath, config.id, (c) => ({ ...c, projectDeleted: { name: project.name, at } }));
          this.emit(workspace.id, config.id, next.currentVersion, 'renamed', next);
        }
        count++;
      } catch {
        // One that cannot be changed stays as it was.
      }
    }
    return count;
  }

  async delete(workspace: ArtifactWorkspace, id: string): Promise<void> {
    assertArtifactId(id);
    const config = await readArtifactConfig(workspace.rootPath, id);
    const wasPage = !!loadPageConfig(workspace.rootPath, id);
    await deleteArtifact(workspace.rootPath, id);
    this.emit(workspace.id, id, config.currentVersion, 'deleted');
    if (wasPage) this.pageChanged(workspace, id);
  }
}

let shared: ArtifactService | null = null;

/** The process's one ArtifactService: the RPC handlers and every session's tools share it. */
export function getArtifactService(): ArtifactService {
  shared ??= new ArtifactService();
  return shared;
}

export { ArtifactStoreError };
export type { ArtifactSessionFacts };
