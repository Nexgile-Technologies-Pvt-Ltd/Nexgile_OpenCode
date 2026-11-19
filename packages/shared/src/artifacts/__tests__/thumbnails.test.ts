import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ArtifactProvenance } from '@nexgile/core/types';
import { createArtifact, readArtifactVersion, updateArtifact } from '../store.ts';
import {
  artifactThumbnailPaths,
  isArtifactThumbnailFresh,
  readArtifactThumbnailImages,
  readArtifactThumbnailRecord,
  THUMBNAILED_ARTIFACT_TYPES,
  thumbnailSchemesFor,
  writeArtifactThumbnail,
} from '../thumbnails.ts';

const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' };
const owner = { kind: 'session', sessionId: 's1' } as const;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'artifact-thumbs-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function make(content = SVG) {
  return createArtifact(root, { type: 'svg', name: 'Company logo mark', description: 'The company logo.', icon: 'image', content, provenance, owner });
}

describe('artifact thumbnails (ART-28)', () => {
  it('captures every visual type, in both schemes unless a deck-like spec draws the same in both', () => {
    expect(THUMBNAILED_ARTIFACT_TYPES).not.toContain('doc');
    expect(THUMBNAILED_ARTIFACT_TYPES).not.toContain('code');
    expect(thumbnailSchemesFor('doc')).toEqual([]);
    expect(thumbnailSchemesFor('code')).toEqual([]);
    expect(thumbnailSchemesFor('html')).toEqual(['light', 'dark']);
    expect(thumbnailSchemesFor('data')).toEqual(['light', 'dark']);
    expect(thumbnailSchemesFor('slides')).toEqual(['light']);
    expect(thumbnailSchemesFor('design')).toEqual(['light']);
  });

  it('writes the images, then the record that names them, and reads them back while fresh', async () => {
    const { config, version } = await make();
    const record = writeArtifactThumbnail(root, config.id, { light: Buffer.from('L'), dark: Buffer.from('D') }, { version: 1, digest: version.digest, width: 640, height: 400 });
    expect(record.schemes).toEqual(['light', 'dark']);
    const paths = artifactThumbnailPaths(root, config.id);
    expect(readFileSync(paths.light, 'utf8')).toBe('L');
    expect(readFileSync(paths.dark, 'utf8')).toBe('D');
    expect(existsSync(`${paths.record}.tmp`)).toBe(false);
    expect(readArtifactThumbnailRecord(root, config.id)).toEqual(record);

    const images = readArtifactThumbnailImages(root, config.id, version.digest);
    expect(images?.light).toBe(`data:image/jpeg;base64,${Buffer.from('L').toString('base64')}`);
    expect(images?.dark).toBe(`data:image/jpeg;base64,${Buffer.from('D').toString('base64')}`);
  });

  it('goes stale when the content changes, and stays fresh for an update with the same content', async () => {
    const { config, version } = await make();
    writeArtifactThumbnail(root, config.id, { light: Buffer.from('L') }, { version: 1, digest: version.digest, width: 640, height: 400 });

    await updateArtifact(root, config.id, { base: 1, content: SVG, author: 'agent' });
    const same = await readArtifactVersion(root, config.id);
    expect(same.version.n).toBe(2);
    expect(isArtifactThumbnailFresh(readArtifactThumbnailRecord(root, config.id), same.version.digest)).toBe(true);

    await updateArtifact(root, config.id, { base: 2, content: SVG.replace('10"/>', '5"/>'), author: 'agent' });
    const changed = await readArtifactVersion(root, config.id);
    expect(isArtifactThumbnailFresh(readArtifactThumbnailRecord(root, config.id), changed.version.digest)).toBe(false);
    expect(readArtifactThumbnailImages(root, config.id, changed.version.digest)).toBeNull();
  });

  it('a light-only capture serves both schemes; no record or a broken one means none', async () => {
    const { config, version } = await make();
    expect(readArtifactThumbnailRecord(root, config.id)).toBeNull();
    expect(readArtifactThumbnailImages(root, config.id, version.digest)).toBeNull();
    const record = writeArtifactThumbnail(root, config.id, { light: Buffer.from('L'), dark: Buffer.alloc(0) }, { version: 1, digest: version.digest, width: 640, height: 400 });
    expect(record.schemes).toEqual(['light']);
    const images = readArtifactThumbnailImages(root, config.id, version.digest);
    expect(images?.light).toBeDefined();
    expect(images?.dark).toBeUndefined();
  });
});
