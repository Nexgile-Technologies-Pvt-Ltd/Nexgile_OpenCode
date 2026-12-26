/**
 * ART-07 (#240): the artifact store, validation, base check, edit pairs,
 * pruning, crash safety and Windows paths.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ARTIFACT_TYPES, type ArtifactProvenance } from '@nexgile/core/types';
import {
  ArtifactEditError,
  ArtifactStaleError,
  ArtifactStoreError,
  __testing,
  applyTextEdits,
  artifactPaths,
  createArtifact,
  deleteArtifact,
  listArtifactConfigs,
  listArtifactVersions,
  patchArtifactConfig,
  readArtifactConfig,
  readArtifactVersion,
  renameOver,
  RENAME_RETRY_MS,
  restoreArtifactVersion,
  setArtifactVersionReference,
  updateArtifact,
  versionFolderName,
} from '../store.ts';
import { countSentences, isArtifactId, newArtifactId, validateArtifactMeta } from '../validation.ts';

const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' };
const owner = { kind: 'session', sessionId: 's1' } as const;

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'artifact-store-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

async function make(content = '# Plan\n\nIntro line.\n', extra: Partial<Parameters<typeof createArtifact>[1]> = {}) {
  return createArtifact(root, {
    type: 'doc',
    name: 'Launch plan',
    description: 'A one-page plan for the launch.',
    icon: 'rocket',
    content,
    provenance,
    owner,
    ...extra,
  });
}

describe('createArtifact', () => {
  it('stores v1 under artifacts/{id}/versions/0001 and writes the record', async () => {
    const { config, version } = await make();
    expect(isArtifactId(config.id)).toBe(true);
    expect(config.id.startsWith('launch-plan-')).toBe(true);
    expect(config.currentVersion).toBe(1);
    expect(config.origin).toBe('local');
    expect(version).toMatchObject({ n: 1, author: 'agent', sessionId: 's1', turnId: 't1' });
    const paths = artifactPaths(root, config.id);
    expect(readFileSync(paths.version(1).content, 'utf8')).toBe('# Plan\n\nIntro line.\n');
    expect(JSON.parse(readFileSync(paths.version(1).meta, 'utf8')).digest).toBe(version.digest);
    expect(JSON.parse(readFileSync(paths.config, 'utf8')).id).toBe(config.id);
    expect(paths.folder).toBe(path.join(root, 'artifacts', config.id));
  });

  it('accepts every one of the 11 types', async () => {
    expect(ARTIFACT_TYPES.length).toBe(11);
    for (const type of ARTIFACT_TYPES) {
      const { config } = await make('x', { type, language: type === 'code' ? 'typescript' : undefined });
      expect(config.type).toBe(type);
    }
    expect((await listArtifactConfigs(root)).length).toBe(11);
  });

  it('refuses a bad name, description, icon or type naming the field', async () => {
    await expect(make('x', { name: 'one two three four five six' })).rejects.toMatchObject({ problem: 'invalid', field: 'name' });
    await expect(make('x', { name: 'Plan' })).rejects.toMatchObject({ field: 'name' });
    await expect(make('x', { description: 'First sentence. Second sentence.' })).rejects.toMatchObject({ field: 'description' });
    await expect(make('x', { icon: 'two words' })).rejects.toMatchObject({ field: 'icon' });
    await expect(make('x', { type: 'pdf' as never })).rejects.toMatchObject({ field: 'type' });
    expect(existsSync(path.join(root, 'artifacts'))).toBe(false);
  });

  it('refuses a version over 5 MB, data: URIs included, naming the limit', async () => {
    const limit = 5 * 1024 * 1024;
    const exact = 'a'.repeat(limit);
    await expect(make(exact)).resolves.toBeDefined();
    const over = `<img src="data:image/png;base64,${'A'.repeat(limit - 33)}">`;
    expect(Buffer.byteLength(over)).toBe(limit + 1);
    const error = await make(over).catch((e) => e);
    expect(error).toBeInstanceOf(ArtifactStoreError);
    expect(error.problem).toBe('too_large');
    expect(error.message).toContain('5 MB');
  });
});

describe('updateArtifact', () => {
  it('create + two updates leave three version folders whose bytes never change', async () => {
    const { config } = await make('v1');
    const paths = artifactPaths(root, config.id);
    const v1 = sha(paths.version(1).content);
    const v1meta = sha(paths.version(1).meta);
    await updateArtifact(root, config.id, { base: 1, content: 'v2', author: 'agent' });
    const v2 = sha(paths.version(2).content);
    await updateArtifact(root, config.id, { base: 2, content: 'v3', author: 'user' });
    expect(readdirSync(paths.versions).sort()).toEqual(['0001', '0002', '0003']);
    expect(sha(paths.version(1).content)).toBe(v1);
    expect(sha(paths.version(1).meta)).toBe(v1meta);
    expect(sha(paths.version(2).content)).toBe(v2);
    for (const n of [1, 2, 3]) {
      const read = await readArtifactVersion(root, config.id, n);
      expect(read.content).toBe(`v${n}`);
      expect(read.version.digest).toBe(sha(paths.version(n).content));
    }
    expect((await readArtifactConfig(root, config.id)).currentVersion).toBe(3);
  });

  it('refuses base 1 when current is 2 with stale_base and v2 content', async () => {
    const { config } = await make('v1');
    await updateArtifact(root, config.id, { base: 1, content: 'v2', author: 'agent' });
    const error = await updateArtifact(root, config.id, { base: 1, content: 'other', author: 'agent' }).catch((e) => e);
    expect(error).toBeInstanceOf(ArtifactStaleError);
    expect(error.problem).toBe('stale_base');
    expect(error.current.n).toBe(2);
    expect(error.content).toBe('v2');
    expect((await readArtifactConfig(root, config.id)).currentVersion).toBe(2);
    // The retry with the right base succeeds.
    const retry = await updateArtifact(root, config.id, { base: 2, content: 'merged', author: 'agent' });
    expect(retry.version.n).toBe(3);
  });

  it('two concurrent updates with the same base: one wins, the other is stale', async () => {
    const { config } = await make('v1');
    const results = await Promise.allSettled([
      updateArtifact(root, config.id, { base: 1, content: 'a', author: 'agent' }),
      updateArtifact(root, config.id, { base: 1, content: 'b', author: 'agent' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled').length).toBe(1);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toBeInstanceOf(ArtifactStaleError);
  });

  it('applies edit pairs to the base content, changing only the matched text', async () => {
    const { config } = await make('Intro is long and slow.\n\nBody stays.\n');
    const { version } = await updateArtifact(root, config.id, {
      base: 1,
      edits: [{ old: 'Intro is long and slow.', new: 'Intro is short.' }],
      author: 'agent',
      changeNote: 'Shorter intro',
    });
    expect(version.changeNote).toBe('Shorter intro');
    expect((await readArtifactVersion(root, config.id)).content).toBe('Intro is short.\n\nBody stays.\n');
  });

  it('refuses an edit pair whose old text matches twice and writes nothing', async () => {
    const { config } = await make('same same');
    const error = await updateArtifact(root, config.id, {
      base: 1,
      edits: [{ old: 'same', new: 'other' }],
      author: 'agent',
    }).catch((e) => e);
    expect(error).toBeInstanceOf(ArtifactEditError);
    expect(error.message).toContain('Edit 1');
    expect(error.found).toBe(2);
    expect(readdirSync(artifactPaths(root, config.id).versions)).toEqual(['0001']);
    expect((await readArtifactConfig(root, config.id)).currentVersion).toBe(1);
  });

  it('refuses an update over 5 MB and keeps the current version', async () => {
    const { config } = await make('v1');
    const error = await updateArtifact(root, config.id, { base: 1, content: 'a'.repeat(5 * 1024 * 1024 + 1), author: 'agent' }).catch((e) => e);
    expect(error.problem).toBe('too_large');
    expect((await readArtifactConfig(root, config.id)).currentVersion).toBe(1);
  });

  it('a crash between the content write and the artifact.json write leaves the previous version current', async () => {
    const { config } = await make('v1');
    await updateArtifact(root, config.id, { base: 1, content: 'v2', author: 'agent' });
    const paths = artifactPaths(root, config.id);
    const crash = await updateArtifact(
      root,
      config.id,
      { base: 2, content: 'v3', author: 'agent' },
      {
        beforeCommit: (target) => {
          if (path.basename(target) === 'artifact.json') throw new Error('injected crash');
        },
      },
    ).catch((e) => e);
    expect(crash.message).toBe('injected crash');
    // v3's folder was written, but the record never named it.
    expect(existsSync(paths.version(3).content)).toBe(true);
    const current = await readArtifactVersion(root, config.id);
    expect(current.version.n).toBe(2);
    expect(current.content).toBe('v2');
    expect((await listArtifactVersions(root, config.id)).map((v) => v.n)).toEqual([1, 2]);
    // No temp files remain next to the record.
    expect(readdirSync(paths.folder).filter((name) => name.includes('.tmp-'))).toEqual([]);
    // The next update replaces the orphan folder.
    await updateArtifact(root, config.id, { base: 2, content: 'v3 again', author: 'agent' });
    expect((await readArtifactVersion(root, config.id, 3)).content).toBe('v3 again');
  });

  it('a crash before the version folder is renamed leaves no version 3 at all', async () => {
    const { config } = await make('v1');
    await updateArtifact(
      root,
      config.id,
      { base: 1, content: 'v2', author: 'agent' },
      { beforeCommit: (target) => { if (path.basename(target) === '0002') throw new Error('crash'); } },
    ).catch(() => {});
    expect(readdirSync(artifactPaths(root, config.id).versions)).toEqual(['0001']);
    expect((await readArtifactVersion(root, config.id)).content).toBe('v1');
  });
});

describe('reading', () => {
  it('a missing version file reads as "cannot be read", not "removed"', async () => {
    const { config } = await make('v1');
    await updateArtifact(root, config.id, { base: 1, content: 'v2', author: 'agent' });
    rmSync(artifactPaths(root, config.id).version(1).content);
    const error = await readArtifactVersion(root, config.id, 1).catch((e) => e);
    expect(error.problem).toBe('version_unreadable');
    expect(error.message).toContain('cannot be read');
    expect((await readArtifactVersion(root, config.id)).content).toBe('v2');
  });

  it('a version past the current one is no_such_version; an unknown id is not_found', async () => {
    const { config } = await make('v1');
    await expect(readArtifactVersion(root, config.id, 2)).rejects.toMatchObject({ problem: 'no_such_version' });
    await expect(readArtifactConfig(root, 'nothing-here')).rejects.toMatchObject({ problem: 'not_found' });
  });

  it('refuses a path-like id', async () => {
    for (const id of ['../x', 'a/b', 'a\\b', '..', '', 'UPPER']) {
      await expect(readArtifactConfig(root, id)).rejects.toMatchObject({ problem: 'bad_id' });
    }
  });

  it('does not list a folder without a record (an artifact never finished)', async () => {
    await make('v1');
    const orphan = path.join(root, 'artifacts', 'half-made-abc123');
    require('node:fs').mkdirSync(orphan, { recursive: true });
    const list = await listArtifactConfigs(root);
    expect(list.length).toBe(1);
  });
});

describe('restore, patch, delete', () => {
  it('restore writes a new version equal to the chosen one', async () => {
    const { config } = await make('v1');
    await updateArtifact(root, config.id, { base: 1, content: 'v2', author: 'agent' });
    const restored = await restoreArtifactVersion(root, config.id, 1, { author: 'user' });
    expect(restored.restored).toBe(true);
    expect(restored.version).toMatchObject({ n: 3, restoredFrom: 1, author: 'user' });
    expect((await readArtifactVersion(root, config.id)).content).toBe('v1');
    const same = await restoreArtifactVersion(root, config.id, 3, { author: 'user' });
    expect(same.restored).toBe(false);
    await expect(restoreArtifactVersion(root, config.id, 1, { author: 'user', base: 2 })).rejects.toBeInstanceOf(ArtifactStaleError);
  });

  it('rename and pin change the record only', async () => {
    const { config } = await make('v1');
    const renamed = await patchArtifactConfig(root, config.id, { name: 'Shorter launch plan', pinned: true });
    expect(renamed).toMatchObject({ name: 'Shorter launch plan', pinned: true, currentVersion: 1 });
    await expect(patchArtifactConfig(root, config.id, { name: ' ' })).rejects.toMatchObject({ field: 'name' });
    // A person names it as they like; 2 to 4 words is the agent's rule
    expect((await patchArtifactConfig(root, config.id, { name: 'Budget' })).name).toBe('Budget');
    expect((await patchArtifactConfig(root, config.id, { name: 'Plan for the summer sale in Graz 🎁' })).name).toBe('Plan for the summer sale in Graz 🎁');
    await patchArtifactConfig(root, config.id, { name: 'Shorter launch plan' });
    const unpinned = await patchArtifactConfig(root, config.id, { pinned: false });
    expect(unpinned.pinned).toBeUndefined();
  });

  it('a favourite is no change: the time it was last worked on stays', async () => {
    const { config } = await make('v1');
    const later = { now: () => '2030-01-01T00:00:00.000Z' };
    const pinned = await patchArtifactConfig(root, config.id, { pinned: true }, later);
    expect(pinned).toMatchObject({ pinned: true, updatedAt: config.updatedAt });
    expect((await patchArtifactConfig(root, config.id, { name: 'Launch plan B' }, later)).updatedAt).toBe(later.now());
  });

  it('delete removes the folder', async () => {
    const { config } = await make('v1');
    await deleteArtifact(root, config.id);
    expect(existsSync(artifactPaths(root, config.id).folder)).toBe(false);
    await expect(deleteArtifact(root, config.id)).rejects.toMatchObject({ problem: 'not_found' });
  });
});

describe('pruning', () => {
  it('at 201 versions keeps v1, the current one and every referenced version', async () => {
    const { config } = await make('v1');
    await setArtifactVersionReference(root, config.id, 'card:s1:m1', 2);
    await setArtifactVersionReference(root, config.id, 'card:s1:m2', 3);
    for (let n = 1; n < 201; n++) {
      await updateArtifact(root, config.id, { base: n, content: `v${n + 1}`, author: 'agent' });
    }
    const kept = (await listArtifactVersions(root, config.id)).map((v) => v.n);
    expect(kept.length).toBe(200);
    expect(kept).toContain(1);
    expect(kept).toContain(2);
    expect(kept).toContain(3);
    expect(kept).toContain(201);
    expect(kept).not.toContain(4);
    // A pruned version reads as unreadable, the artifact is still there.
    await expect(readArtifactVersion(root, config.id, 4)).rejects.toMatchObject({ problem: 'version_unreadable' });
  }, 60_000);

  it('prune never removes protected versions even when nothing else is left', async () => {
    const { config } = await make('v1');
    await updateArtifact(root, config.id, { base: 1, content: 'v2', author: 'agent' });
    await updateArtifact(root, config.id, { base: 2, content: 'v3', author: 'agent' });
    const current = await setArtifactVersionReference(root, config.id, 'card', 2);
    const removed = await __testing.pruneVersions(root, current, 1);
    expect(removed).toEqual([]);
    expect(statSync(artifactPaths(root, config.id).version(2).dir).isDirectory()).toBe(true);
  });
});

describe('paths', () => {
  it('builds the win32 form with path.win32', () => {
    const paths = artifactPaths('C:\\Users\\me\\.nexgile\\workspaces\\ws', 'launch-plan-a1b2c3', path.win32);
    expect(paths.folder).toBe('C:\\Users\\me\\.nexgile\\workspaces\\ws\\artifacts\\launch-plan-a1b2c3');
    expect(paths.version(12).content).toBe('C:\\Users\\me\\.nexgile\\workspaces\\ws\\artifacts\\launch-plan-a1b2c3\\versions\\0012\\content');
    expect(paths.config.endsWith('\\artifact.json')).toBe(true);
    expect(() => artifactPaths('C:\\ws', '..\\x', path.win32)).toThrow(ArtifactStoreError);
  });

  it('pads version folders to four digits', () => {
    expect(versionFolderName(1)).toBe('0001');
    expect(versionFolderName(200)).toBe('0200');
    expect(versionFolderName(12345)).toBe('12345');
  });
});

describe('renameOver (a file Windows will not replace while it is open)', () => {
  const refused = (code: string) => Object.assign(new Error(`${code}: operation not permitted, rename`), { code });
  /** A rename refused `times` times with `code`, then done */
  const flaky = (times: number, code = 'EPERM') => {
    const calls: number[] = [];
    return {
      calls,
      rename: async () => {
        calls.push(Date.now());
        if (calls.length <= times) throw refused(code);
      },
    };
  };

  it('asks Windows again while it refuses, until it lets the file be replaced', async () => {
    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      const fake = flaky(3, code);
      await renameOver('a.tmp', 'a', { platform: 'win32', rename: fake.rename });
      expect(fake.calls.length).toBe(4);
    }
  });

  it('gives up with the refusal once it lasts, and asks once on other platforms or for another error', async () => {
    const lasting = flaky(Infinity);
    await expect(renameOver('a.tmp', 'a', { platform: 'win32', rename: lasting.rename })).rejects.toMatchObject({ code: 'EPERM' });
    expect(lasting.calls.length).toBe(RENAME_RETRY_MS.length + 1);
    const linux = flaky(1);
    await expect(renameOver('a.tmp', 'a', { platform: 'linux', rename: linux.rename })).rejects.toMatchObject({ code: 'EPERM' });
    expect(linux.calls.length).toBe(1);
    const missing = flaky(1, 'ENOENT');
    await expect(renameOver('a.tmp', 'a', { platform: 'win32', rename: missing.rename })).rejects.toMatchObject({ code: 'ENOENT' });
    expect(missing.calls.length).toBe(1);
  });
});

describe('validation helpers', () => {
  it('newArtifactId makes a safe id', () => {
    expect(newArtifactId('Q3 Launch Plan!', () => 'abc123')).toBe('q3-launch-plan-abc123');
    expect(newArtifactId('???', () => 'abc123')).toBe('artifact-abc123');
  });

  it('counts sentences', () => {
    expect(countSentences('One sentence.')).toBe(1);
    expect(countSentences('No stop')).toBe(1);
    expect(countSentences('One. Two!')).toBe(2);
  });

  it('validateArtifactMeta lists every problem', () => {
    expect(validateArtifactMeta({ type: 'doc', name: 'Launch plan', description: 'A plan.', icon: 'rocket' })).toEqual([]);
    expect(validateArtifactMeta({}).map((p) => p.field)).toEqual(['type', 'name', 'description', 'icon']);
  });

  it('applyTextEdits applies pairs in order and reports a miss', () => {
    expect(applyTextEdits('a b c', [{ old: 'a', new: 'x' }, { old: 'x b', new: 'y' }])).toEqual({ ok: true, content: 'y c' });
    expect(applyTextEdits('a b c', [{ old: 'z', new: 'x' }])).toEqual({ ok: false, index: 0, found: 0 });
    expect(applyTextEdits('a', [{ old: '', new: 'x' }])).toEqual({ ok: false, index: 0, found: 0 });
  });
});

describe('version list marks unreadable versions (ART-38)', () => {
  it('lists a version whose content is gone as unreadable, and refuses to restore it', async () => {
    const { config } = await make('# v1\n');
    await updateArtifact(root, config.id, { base: 1, content: '# v2\n', author: 'agent', changeNote: 'Second' });
    rmSync(artifactPaths(root, config.id).version(1).content);
    const versions = await listArtifactVersions(root, config.id);
    expect(versions.map(v => [v.n, v.unreadable ?? false])).toEqual([[1, true], [2, false]]);
    await expect(restoreArtifactVersion(root, config.id, 1, { author: 'user' })).rejects.toMatchObject({ problem: 'version_unreadable' });
    expect((await readArtifactConfig(root, config.id)).currentVersion).toBe(2);
  });
});
