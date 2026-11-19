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
  ArtifactChangedEvent,
  ArtifactChangeKind,
  ArtifactConfig,
  ArtifactCreateRequest,
  ArtifactListFilters,
  ArtifactVersion,
  ArtifactVersionResult,
} from '@nexgile/core/types';
import {
  ArtifactStoreError,
  createArtifact,
  deleteArtifact,
  listArtifactConfigs,
  listArtifactVersions,
  patchArtifactConfig,
  readArtifactConfig,
  readArtifactVersion,
  restoreArtifactVersion,
  updateArtifact,
  type ArtifactTextEdit,
  type ArtifactWriteResult,
  type CreateArtifactInput,
} from '@nexgile/shared/artifacts/store';
import { isArtifactId } from '@nexgile/shared/artifacts/validation';
import { assertNoSecretInContent, assertNoSecretInEdits } from '@nexgile/shared/artifacts/secret-check';
import { resolveArtifactProvenance, userArtifactProvenance, type ArtifactSessionFacts } from './provenance';

/** The workspace an artifact call works in. */
export interface ArtifactWorkspace {
  id: string;
  rootPath: string;
}

/** Who is writing: an agent in a session, or the person (optionally from a chat). */
export type ArtifactWriter =
  | { kind: 'agent'; facts: ArtifactSessionFacts }
  | { kind: 'user'; facts?: ArtifactSessionFacts };

export type ArtifactChangeSink = (workspaceId: string, event: ArtifactChangedEvent) => void;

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
    return filterArtifacts(await listArtifactConfigs(workspace.rootPath), filters);
  }

  async get(workspace: ArtifactWorkspace, id: string): Promise<ArtifactConfig | null> {
    assertArtifactId(id);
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
    input: Omit<ArtifactCreateRequest, 'sessionId'>,
    writer: ArtifactWriter,
  ): Promise<ArtifactWriteResult> {
    // ART-23: nothing is stored while it holds a credential (any surface: agent or person)
    assertNoSecretInContent(input.content, 'create');
    const { provenance, owner } = writer.facts
      ? resolveArtifactProvenance(writer.facts, writer.kind)
      : userArtifactProvenance();
    const storeInput: CreateArtifactInput = {
      type: input.type,
      name: input.name,
      description: input.description,
      icon: input.icon,
      ...(input.language ? { language: input.language } : {}),
      content: input.content,
      provenance,
      owner,
      origin: input.origin ?? 'local',
      ...(input.importedFrom ? { importedFrom: input.importedFrom } : {}),
      author: writer.kind,
    };
    const written = await createArtifact(workspace.rootPath, storeInput);
    this.emit(workspace.id, written.config.id, written.version.n, 'created', written.config);
    return written;
  }

  /** Writes the next version: whole `content` or `edits` against `base`. Refused with `stale_base` when `base` is not current. */
  async update(
    workspace: ArtifactWorkspace,
    id: string,
    input: { base: number; content?: string; edits?: readonly ArtifactTextEdit[]; changeNote?: string },
    writer: ArtifactWriter,
  ): Promise<ArtifactWriteResult> {
    assertArtifactId(id);
    // ART-23: the whole new version, or each edit's new text, before the store is touched
    if (input.content !== undefined) assertNoSecretInContent(input.content, 'update', id);
    if (input.edits !== undefined) assertNoSecretInEdits(input.edits, id);
    const written = await updateArtifact(workspace.rootPath, id, {
      base: input.base,
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.edits !== undefined ? { edits: input.edits } : {}),
      author: writer.kind,
      sessionId: writer.facts?.sessionId || undefined,
      turnId: writer.facts?.turnId || undefined,
      changeNote: input.changeNote,
    });
    this.emit(workspace.id, id, written.version.n, 'updated', written.config);
    return written;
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
      sessionId: writer.facts?.sessionId || undefined,
      turnId: writer.facts?.turnId || undefined,
      ...(base !== undefined ? { base } : {}),
    });
    if (written.restored) this.emit(workspace.id, id, written.version.n, 'updated', written.config);
    return written.config;
  }

  async rename(workspace: ArtifactWorkspace, id: string, name: string): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const config = await patchArtifactConfig(workspace.rootPath, id, { name });
    this.emit(workspace.id, id, config.currentVersion, 'renamed', config);
    return config;
  }

  async pin(workspace: ArtifactWorkspace, id: string, pinned: boolean): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const config = await patchArtifactConfig(workspace.rootPath, id, { pinned });
    this.emit(workspace.id, id, config.currentVersion, 'pinned', config);
    return config;
  }

  /** A new artifact holding the current version's content, made by the person. */
  async duplicate(workspace: ArtifactWorkspace, id: string): Promise<ArtifactConfig> {
    assertArtifactId(id);
    const current = await readArtifactVersion(workspace.rootPath, id);
    const source = current.config;
    const written = await createArtifact(workspace.rootPath, {
      type: source.type,
      name: duplicateName(source.name),
      description: source.description,
      icon: source.icon,
      ...(source.language ? { language: source.language } : {}),
      content: current.content,
      provenance: { ...source.provenance, createdBy: 'user' },
      owner: { kind: 'user' },
      origin: source.origin,
      ...(source.importedFrom ? { importedFrom: source.importedFrom } : {}),
      author: 'user',
      changeNote: `Copy of "${source.name}" version ${current.version.n}`,
    });
    this.emit(workspace.id, written.config.id, 1, 'created', written.config);
    return written.config;
  }

  /** Tells open views an html or data artifact's live data changed (write_artifact_data); no new version. */
  notifyData(workspace: ArtifactWorkspace, config: ArtifactConfig): void {
    this.emit(workspace.id, config.id, config.currentVersion, 'data', config);
  }

  async delete(workspace: ArtifactWorkspace, id: string): Promise<void> {
    assertArtifactId(id);
    const config = await readArtifactConfig(workspace.rootPath, id);
    await deleteArtifact(workspace.rootPath, id);
    this.emit(workspace.id, id, config.currentVersion, 'deleted');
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
