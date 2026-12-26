/**
 * The person's unsaved edits to an artifact (ART-39, #272): a draft, not a version. The editor
 * writes it every few seconds while the person types, so an edit survives a crash or a restart;
 * Save turns it into a version authored by the person and removes it; Discard removes it.
 *
 * ```
 * {workspaceRootPath}/artifacts/{id}/draft.json   { base, content, savedAt }
 * ```
 *
 * `base` is the version the person started from. When the artifact's current version has moved
 * past it (the agent saved meanwhile), the draft is in conflict (`draftConflict`): the viewer
 * offers Merge (a three-way merge from `base`), Keep mine and Discard mine. A draft is removed
 * with its artifact.
 */

import { randomBytes } from 'crypto';
import * as fs from 'fs/promises';
import * as nodePath from 'path';
import { ARTIFACT_LIMITS, ARTIFACT_DRAFT_INTERVAL_MS, type ArtifactDraft, type ArtifactDraftState } from '@nexgile/core/types';

export type { ArtifactDraft };
/** How often the editor saves a draft while the person types. */
export { ARTIFACT_DRAFT_INTERVAL_MS };
import { artifactPaths, readArtifactConfig, readArtifactVersion, serializeArtifactWrite, ArtifactStoreError } from './store.ts';
import { merge3, type Merge3Result } from './merge3.ts';

export const ARTIFACT_DRAFT_FILENAME = 'draft.json';

export function artifactDraftPath(workspaceRootPath: string, id: string): string {
  return nodePath.join(artifactPaths(workspaceRootPath, id).folder, ARTIFACT_DRAFT_FILENAME);
}

function isDraft(value: unknown): value is ArtifactDraft {
  if (!value || typeof value !== 'object') return false;
  const v = value as Partial<ArtifactDraft>;
  return typeof v.base === 'number' && Number.isInteger(v.base) && v.base >= 1 && typeof v.content === 'string' && typeof v.savedAt === 'string';
}

/** The draft of artifact `id`, or null when there is none (or it cannot be read). */
export async function readArtifactDraft(workspaceRootPath: string, id: string): Promise<ArtifactDraft | null> {
  try {
    const value: unknown = JSON.parse(await fs.readFile(artifactDraftPath(workspaceRootPath, id), 'utf8'));
    return isDraft(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Writes the draft (temp + rename, so a crash leaves the previous draft whole). Refuses a draft
 * of an artifact that does not exist, a base that is not one of its versions, or content over
 * the version size limit.
 */
export async function saveArtifactDraft(
  workspaceRootPath: string,
  id: string,
  draft: { base: number; content: string },
  now: () => string = () => new Date().toISOString(),
): Promise<ArtifactDraft> {
  const config = await readArtifactConfig(workspaceRootPath, id);
  if (!Number.isInteger(draft.base) || draft.base < 1 || draft.base > config.currentVersion) {
    throw new ArtifactStoreError('no_such_version', `Version ${draft.base} of "${id}" does not exist.`);
  }
  if (Buffer.byteLength(draft.content, 'utf8') > ARTIFACT_LIMITS.maxVersionBytes) {
    throw new ArtifactStoreError('too_large', `The draft is larger than ${ARTIFACT_LIMITS.maxVersionBytes} bytes.`);
  }
  const record: ArtifactDraft = { base: draft.base, content: draft.content, savedAt: now() };
  const file = artifactDraftPath(workspaceRootPath, id);
  await serializeArtifactWrite(nodePath.dirname(file), async () => {
    const temp = `${file}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
    await fs.writeFile(temp, JSON.stringify(record), 'utf8');
    try {
      await fs.rename(temp, file);
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  });
  return record;
}

export async function discardArtifactDraft(workspaceRootPath: string, id: string): Promise<void> {
  const file = artifactDraftPath(workspaceRootPath, id);
  await serializeArtifactWrite(nodePath.dirname(file), () => fs.rm(file, { force: true }));
}

export interface ArtifactDraftConflict {
  /** The version the draft started from */
  base: number;
  /** The artifact's current version, saved after the draft started */
  current: number;
}

/** Whether the artifact moved past the draft's base since the person started editing. */
export async function draftConflict(workspaceRootPath: string, id: string, draft: ArtifactDraft): Promise<ArtifactDraftConflict | null> {
  const config = await readArtifactConfig(workspaceRootPath, id);
  return config.currentVersion > draft.base ? { base: draft.base, current: config.currentVersion } : null;
}

/**
 * Merge for the conflict banner: the draft against the current version, from the draft's base.
 * Conflicting regions keep both texts between markers; nothing is lost.
 */
export async function mergeArtifactDraft(
  workspaceRootPath: string,
  id: string,
  draft: ArtifactDraft,
  labels?: { mine: string; theirs: string },
): Promise<Merge3Result & { current: number }> {
  const config = await readArtifactConfig(workspaceRootPath, id);
  const [base, current] = await Promise.all([
    readArtifactVersion(workspaceRootPath, id, draft.base),
    readArtifactVersion(workspaceRootPath, id, config.currentVersion),
  ]);
  const named = labels ?? { mine: 'Your edits', theirs: `Version ${config.currentVersion}` };
  return { ...merge3(base.content, draft.content, current.content, { ...named, markdown: config.type === 'doc' }), current: config.currentVersion };
}

/**
 * The draft for the viewer, with its conflict. A draft whose text is already the current
 * version's (Save wrote the version, then the app stopped before the draft was removed) is
 * removed and not returned.
 */
export async function artifactDraftState(workspaceRootPath: string, id: string): Promise<ArtifactDraftState | null> {
  const draft = await readArtifactDraft(workspaceRootPath, id);
  if (!draft) return null;
  const current = await readArtifactVersion(workspaceRootPath, id);
  if (current.content === draft.content) {
    await discardArtifactDraft(workspaceRootPath, id);
    return null;
  }
  return { draft, conflict: current.config.currentVersion > draft.base ? { base: draft.base, current: current.config.currentVersion } : null };
}
