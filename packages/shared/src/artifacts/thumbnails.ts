/**
 * Artifact thumbnails (ART-28, #261): the gallery poster of every visual type, in the light and
 * the dark scheme, kept next to the artifact:
 *
 *   {workspaceRootPath}/artifacts/{id}/
 *     ├── thumbnail.jpg        light (ARTIFACT_THUMBNAIL_FILENAME, ART-07)
 *     ├── thumbnail-dark.jpg   dark, for types drawn differently in the dark scheme
 *     └── thumbnail.json       which version (and content digest) they show
 *
 * The record is written after the images, so it never names a capture that is not complete.
 * A thumbnail is fresh while its digest is the current version's: an update with unchanged
 * content (or a rename, a pin) is never captured again. Capture is server-core's
 * (`artifacts/capture/artifact-thumbnailer.ts`, with the desktop's or the runner's capture); this
 * module only owns the files and the freshness.
 */

import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ArtifactType } from '@nexgile/core/types';
import { ARTIFACT_THUMBNAIL_FILENAME, artifactPaths } from './store';

export const ARTIFACT_THUMBNAIL_DARK_FILENAME = 'thumbnail-dark.jpg';
export const ARTIFACT_THUMBNAIL_RECORD_FILENAME = 'thumbnail.json';

export type ThumbnailScheme = 'light' | 'dark';

/** Types the gallery shows as a captured thumbnail; `doc` and `code` cards draw their content live. */
export const THUMBNAILED_ARTIFACT_TYPES: readonly ArtifactType[] = ['html', 'svg', 'mermaid', 'slides', 'design', 'data', 'sheet', 'whiteboard', 'app'];

/** Types a deck-like spec draws the same in both schemes: one capture serves both. */
const SCHEME_INDEPENDENT: ReadonlySet<ArtifactType> = new Set(['slides', 'design']);

export function artifactHasThumbnail(type: ArtifactType): boolean {
  return THUMBNAILED_ARTIFACT_TYPES.includes(type);
}

/** The schemes a type is captured in. */
export function thumbnailSchemesFor(type: ArtifactType): ThumbnailScheme[] {
  if (!artifactHasThumbnail(type)) return [];
  return SCHEME_INDEPENDENT.has(type) ? ['light'] : ['light', 'dark'];
}

export interface ArtifactThumbnailRecord {
  /** The version captured. */
  version: number;
  /** That version's content digest: the capture stays fresh while the current version has it. */
  digest: string;
  capturedAt: string;
  width: number;
  height: number;
  /** The schemes written; a missing dark one means the light one serves both. */
  schemes: ThumbnailScheme[];
}

export function artifactThumbnailPaths(workspaceRootPath: string, id: string) {
  const { folder } = artifactPaths(workspaceRootPath, id);
  return {
    light: join(folder, ARTIFACT_THUMBNAIL_FILENAME),
    dark: join(folder, ARTIFACT_THUMBNAIL_DARK_FILENAME),
    record: join(folder, ARTIFACT_THUMBNAIL_RECORD_FILENAME),
  };
}

export function readArtifactThumbnailRecord(workspaceRootPath: string, id: string): ArtifactThumbnailRecord | null {
  const { record } = artifactThumbnailPaths(workspaceRootPath, id);
  if (!existsSync(record)) return null;
  try {
    const parsed = JSON.parse(readFileSync(record, 'utf8')) as Partial<ArtifactThumbnailRecord>;
    if (typeof parsed.digest !== 'string' || typeof parsed.version !== 'number' || !Array.isArray(parsed.schemes)) return null;
    return parsed as ArtifactThumbnailRecord;
  } catch {
    return null;
  }
}

/** Whether a thumbnail already shows the content with this digest. */
export function isArtifactThumbnailFresh(record: ArtifactThumbnailRecord | null, digest: string): boolean {
  return !!record && record.digest === digest;
}

function writeAtomic(path: string, data: Uint8Array | string): void {
  const tmp = `${path}.tmp`;
  try {
    writeFileSync(tmp, data);
    renameSync(tmp, path);
  } catch (error) {
    // A full disk leaves no half-written file behind (RUN-15)
    rmSync(tmp, { force: true });
    throw error;
  }
}

/** Writes the captured images, then the record that names them. */
export function writeArtifactThumbnail(
  workspaceRootPath: string,
  id: string,
  images: Partial<Record<ThumbnailScheme, Uint8Array>>,
  record: Omit<ArtifactThumbnailRecord, 'schemes' | 'capturedAt'> & { capturedAt?: string },
): ArtifactThumbnailRecord {
  const paths = artifactThumbnailPaths(workspaceRootPath, id);
  const schemes: ThumbnailScheme[] = [];
  for (const scheme of ['light', 'dark'] as const) {
    const image = images[scheme];
    if (!image || image.byteLength === 0) continue;
    writeAtomic(paths[scheme], image);
    schemes.push(scheme);
  }
  const full: ArtifactThumbnailRecord = { ...record, capturedAt: record.capturedAt ?? new Date().toISOString(), schemes };
  writeAtomic(paths.record, JSON.stringify(full, null, 2));
  return full;
}

export interface ArtifactThumbnailImages {
  version: number;
  digest: string;
  /** `data:image/jpeg;base64,…` per scheme written. */
  light?: string;
  dark?: string;
}

/** The thumbnail as data URLs, when one is fresh for `digest` (else null: the card shows its placeholder). */
export function readArtifactThumbnailImages(workspaceRootPath: string, id: string, digest: string): ArtifactThumbnailImages | null {
  const record = readArtifactThumbnailRecord(workspaceRootPath, id);
  if (!record || !isArtifactThumbnailFresh(record, digest)) return null;
  const paths = artifactThumbnailPaths(workspaceRootPath, id);
  const out: ArtifactThumbnailImages = { version: record.version, digest: record.digest };
  for (const scheme of record.schemes) {
    try {
      out[scheme] = `data:image/jpeg;base64,${readFileSync(paths[scheme]).toString('base64')}`;
    } catch {
      // A file removed by hand: that scheme falls back to the other one
    }
  }
  return out.light || out.dark ? out : null;
}
