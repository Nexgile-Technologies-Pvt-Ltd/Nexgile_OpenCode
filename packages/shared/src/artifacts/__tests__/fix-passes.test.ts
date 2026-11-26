/**
 * The fix passes of one message (design parity audit P1): a turn's later writes fold into the
 * version it made, a fix pass that leaves contrast or cut-off text gets one more pass, and what the
 * last pass leaves is kept on the version for its card.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { ArtifactProvenance } from '@nexgile/core/types';
import {
  ArtifactStaleError,
  artifactPaths,
  createArtifact,
  listArtifactVersions,
  changeArtifactConfig,
  readArtifactConfig,
  readArtifactVersion,
  recordArtifactCheckLeft,
  recordArtifactRenderCheck,
  updateArtifact,
} from '../store.ts';
import {
  FIRST_PASS_ASK,
  LAST_PASS_TEXT,
  checkPassOf,
  fixPassText,
  foldedVersionNote,
  isStickyFinding,
  passInstruction,
  stickyFindingLabel,
  stickyFindings,
  stickyKindsText,
} from '../fix-passes.ts';
import { renderCheckText } from '../render-check/report.ts';
import { artifactDraftState, saveArtifactDraft } from '../drafts.ts';

const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' };
const owner = { kind: 'session', sessionId: 's1' } as const;
const agent = { author: 'agent' as const, sessionId: 's1', turnId: 't1', fold: true };

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'artifact-fold-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function make(content = '# Plan\n\nIntro line.\n') {
  return createArtifact(root, { type: 'doc', name: 'Launch plan', description: 'A one-page plan.', icon: 'rocket', content, provenance, owner });
}

const versionFolders = (id: string) => readdirSync(path.join(root, 'artifacts', id, 'versions')).sort();

describe('updateArtifact with fold', () => {
  it("the same agent's next write in its turn replaces the version: same number and first time, new content, counted", async () => {
    const { config } = await make();
    const first = await readArtifactVersion(root, config.id, 1);
    const written = await updateArtifact(root, config.id, { base: 1, content: '# Plan\n\nFixed.\n', changeNote: 'Fix', ...agent }, { now: () => '2026-11-26T10:00:00.000Z' });
    expect(written.folded).toBe(true);
    expect(written.version.n).toBe(1);
    expect(written.config.currentVersion).toBe(1);
    expect(written.config.updatedAt).toBe('2026-11-26T10:00:00.000Z');
    expect(written.config.currentRevisedAt).toBe('2026-11-26T10:00:00.000Z');
    expect((await readArtifactConfig(root, config.id)).currentRevisedAt).toBe('2026-11-26T10:00:00.000Z');
    expect(written.version.createdAt).toBe(first.version.createdAt);
    expect(written.version.revisedAt).toBe('2026-11-26T10:00:00.000Z');
    expect(written.version.passes).toBe(1);
    expect(written.version.digest).not.toBe(first.version.digest);
    expect(versionFolders(config.id)).toEqual(['0001']);
    expect((await readArtifactVersion(root, config.id, 1)).content).toBe('# Plan\n\nFixed.\n');

    // Edits apply to the folded content, and the count goes on
    const edited = await updateArtifact(root, config.id, { base: 1, edits: [{ old: 'Fixed.', new: 'Fixed again.' }], ...agent });
    expect(edited.version).toMatchObject({ n: 1, passes: 2 });
    expect((await readArtifactVersion(root, config.id)).content).toBe('# Plan\n\nFixed again.\n');
  });

  it('the earlier write\'s render check pictures go with it', async () => {
    const { config } = await make();
    await recordArtifactRenderCheck(root, config.id, 1, { status: 'checked', checkedAt: 'x', findings: [], pictures: [] }, [{ file: '390-light.jpg', bytes: new Uint8Array([1]) }]);
    const check = path.join(artifactPaths(root, config.id).version(1).dir, 'check');
    expect(existsSync(path.join(check, '390-light.jpg'))).toBe(true);
    await updateArtifact(root, config.id, { base: 1, content: 'Fixed.', ...agent });
    expect(existsSync(check)).toBe(false);
    expect((await readArtifactVersion(root, config.id, 1)).version.check).toBeUndefined();
  });

  it('a version keeps its own change note; a fix pass names one only when it had none', async () => {
    const { config } = await make();
    const later = { ...agent, turnId: 't2' };
    await updateArtifact(root, config.id, { base: 1, content: 'Shorter.', changeNote: 'Shorter intro', ...later });
    const fixed = await updateArtifact(root, config.id, { base: 2, content: 'Shorter, fixed.', changeNote: 'Contrast', ...later });
    expect(fixed.version).toMatchObject({ n: 2, changeNote: 'Shorter intro', passes: 1 });
    // The next new version has not been revised
    const third = await updateArtifact(root, config.id, { base: 2, content: 'Third.', ...agent, turnId: 't3' });
    expect(third.config.currentRevisedAt).toBeUndefined();
    const created = await make();
    const first = await updateArtifact(root, created.config.id, { base: 1, content: 'Fixed.', changeNote: 'Fit the phone', ...agent });
    expect(first.version.changeNote).toBe('Fit the phone');
  });

  it('writes the next version when anything differs: another turn, session or author, no fold asked, or a comment on it', async () => {
    const cases: Array<[string, Parameters<typeof updateArtifact>[2]]> = [
      ['another turn', { base: 1, content: 'B', ...agent, turnId: 't2' }],
      ['another session', { base: 1, content: 'B', ...agent, sessionId: 's2' }],
      ['the person', { base: 1, content: 'B', ...agent, author: 'user' }],
      ['no fold', { base: 1, content: 'B', author: 'agent', sessionId: 's1', turnId: 't1' }],
      ['no turn', { base: 1, content: 'B', author: 'agent', sessionId: 's1', fold: true }],
    ];
    for (const [why, update] of cases) {
      const { config } = await make();
      const written = await updateArtifact(root, config.id, update);
      expect(written.version.n, why).toBe(2);
      expect(written.folded, why).toBeUndefined();
      expect(versionFolders(config.id), why).toEqual(['0001', '0002']);
    }
    // A comment the person pinned to version 1 keeps it as it is
    const { config } = await make();
    await changeArtifactConfig(root, config.id, (current) => ({ ...current, comments: [{ id: 'c1', version: 1, text: 'Bigger title' }] }));
    const written = await updateArtifact(root, config.id, { base: 1, content: 'B', ...agent });
    expect(written.version.n).toBe(2);
  });

  it('a version the person wrote in between is never folded over: the agent writes the next one', async () => {
    const { config } = await make();
    await updateArtifact(root, config.id, { base: 1, content: 'Mine.', author: 'user' });
    const written = await updateArtifact(root, config.id, { base: 2, content: 'Agent again.', ...agent });
    expect(written.version.n).toBe(3);
    expect((await readArtifactVersion(root, config.id, 2)).content).toBe('Mine.');
  });

  it("the person's unsaved edits on the version keep it: the agent's write is the next version, a conflict their editor offers to merge", async () => {
    const { config } = await make();
    await saveArtifactDraft(root, config.id, { base: 1, content: '# Plan\n\nMy words.\n' });
    const written = await updateArtifact(root, config.id, { base: 1, content: '# Plan\n\nFixed.\n', ...agent });
    expect(written.folded).toBeUndefined();
    expect(written.version.n).toBe(2);
    expect((await readArtifactVersion(root, config.id, 1)).content).toBe('# Plan\n\nIntro line.\n');
    expect((await artifactDraftState(root, config.id))?.conflict).toEqual({ base: 1, current: 2 });
    // A draft on an older version does not hold the current one: the next write folds into version 2
    expect((await updateArtifact(root, config.id, { base: 2, content: '# Plan\n\nFixed again.\n', ...agent })).version).toMatchObject({ n: 2, passes: 1 });
  });

  it("a person's save made on what the fix pass replaced is stale (baseDigest), not written over the fix", async () => {
    const { config } = await make();
    const seen = (await readArtifactVersion(root, config.id, 1)).version.digest;
    await updateArtifact(root, config.id, { base: 1, content: 'Fixed.', ...agent });
    await expect(updateArtifact(root, config.id, { base: 1, content: 'Mine.', author: 'user', baseDigest: seen })).rejects.toBeInstanceOf(ArtifactStaleError);
    expect((await readArtifactVersion(root, config.id)).content).toBe('Fixed.');
  });

  it('baseDigest: a write built on content that was folded over meanwhile is stale, with the current content', async () => {
    const { config } = await make();
    const seen = (await readArtifactVersion(root, config.id, 1)).version.digest;
    await updateArtifact(root, config.id, { base: 1, content: 'A.', ...agent, baseDigest: seen });
    let error: unknown;
    try {
      await updateArtifact(root, config.id, { base: 1, content: 'B.', ...agent, baseDigest: seen });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ArtifactStaleError);
    expect((error as ArtifactStaleError).content).toBe('A.');
    expect((await readArtifactVersion(root, config.id)).content).toBe('A.');
    // The digest of what is there now writes
    const now = (await readArtifactVersion(root, config.id, 1)).version.digest;
    expect((await updateArtifact(root, config.id, { base: 1, content: 'C.', ...agent, baseDigest: now })).version.passes).toBe(2);
  });

  it('the size limit still refuses a folded write, and the version stays as it was', async () => {
    const { config } = await make();
    await expect(updateArtifact(root, config.id, { base: 1, content: 'x'.repeat(6 * 1024 * 1024), ...agent })).rejects.toThrow();
    expect((await readArtifactVersion(root, config.id)).content).toBe('# Plan\n\nIntro line.\n');
    expect((await listArtifactVersions(root, config.id))[0]!.passes).toBeUndefined();
  });

  it('an interrupted folded write leaves the version whole (temp folder, then rename)', async () => {
    const { config } = await make();
    await expect(
      updateArtifact(root, config.id, { base: 1, content: 'Half.', ...agent }, { beforeCommit: () => { throw new Error('crash') } }),
    ).rejects.toThrow('crash');
    // The rename never happened: the old folder was removed only right before it, so the record still names v1
    const record = await readArtifactConfig(root, config.id);
    expect(record.currentVersion).toBe(1);
  });
});

describe('recordArtifactCheckLeft', () => {
  it('keeps what the passes left on the version, and an empty list removes it', async () => {
    const { config } = await make();
    const left = [{ kind: 'contrast', text: 'Contrast: 2.1:1 on the eyebrow.' }];
    const kept = await recordArtifactCheckLeft(root, config.id, 1, left, () => 'now');
    expect(kept?.check).toEqual({ ok: false, checkedAt: 'now', left });
    expect((await readArtifactVersion(root, config.id, 1)).version.check?.left).toEqual(left);
    const cleared = await recordArtifactCheckLeft(root, config.id, 1, []);
    expect(cleared?.check?.left).toBeUndefined();
    // Nothing to keep and nothing kept: the version is not written at all
    const { config: other } = await make();
    expect((await recordArtifactCheckLeft(root, other.id, 1, []))?.check).toBeUndefined();
    // A version no longer there is left alone
    expect(await recordArtifactCheckLeft(root, config.id, 9, left)).toBeNull();
  });

  it('a render check recorded after it keeps it', async () => {
    const { config } = await make();
    const dir = artifactPaths(root, config.id).version(1).dir;
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'keep'), '');
    await recordArtifactCheckLeft(root, config.id, 1, [{ kind: 'cut-off', text: 'Cut off.' }]);
    const after = await recordArtifactRenderCheck(root, config.id, 1, { status: 'checked', checkedAt: 'y', findings: [{ kind: 'cut-off', text: 'Cut off.' }], pictures: [] });
    expect(after?.check?.left).toEqual([{ kind: 'cut-off', text: 'Cut off.' }]);
    expect(after?.check?.ok).toBe(false);
  });
});

describe('the passes and their words', () => {
  it('counts the writes before this one: first, fix, then last', () => {
    expect([0, 1, 2, 3, 9].map(checkPassOf)).toEqual(['first', 'fix', 'last', 'last', 'last']);
  });

  it('only contrast, cut-off, overflowing and unfitted text are sticky', () => {
    expect(['contrast', 'cut-off', 'overflow', 'text-fit'].every((kind) => isStickyFinding({ kind }))).toBe(true);
    expect(['color', 'console', 'design', 'safe-area', 'faces', 'darkOnly'].some((kind) => isStickyFinding({ kind }))).toBe(false);
    expect(stickyFindings([
      { kind: 'contrast', text: 'a' },
      { kind: 'console', text: 'b' },
      { kind: 'contrast', text: 'a' },
      { kind: 'text-fit', text: 'c' },
    ])).toEqual([{ kind: 'contrast', text: 'a' }, { kind: 'text-fit', text: 'c' }]);
    expect(stickyFindingLabel('text-fit')).toBe('cutOff');
    expect(stickyFindingLabel('console')).toBeNull();
    expect(stickyKindsText([{ kind: 'overflow' }, { kind: 'contrast' }, { kind: 'cut-off' }])).toBe('contrast, cut-off text and overflow');
    expect(stickyKindsText([{ kind: 'text-fit' }])).toBe('cut-off text');
  });

  it('the first pass asks for one update; the fix pass only for what is sticky; a later pass for nothing', () => {
    expect(passInstruction('first', [])).toBeNull();
    expect(passInstruction('first', [{ kind: 'console' }])).toBe(FIRST_PASS_ASK);
    expect(passInstruction('fix', [{ kind: 'console' }])).toBe(LAST_PASS_TEXT);
    expect(passInstruction('fix', [{ kind: 'contrast' }, { kind: 'console' }])).toBe(fixPassText([{ kind: 'contrast' }]));
    expect(fixPassText([{ kind: 'contrast' }, { kind: 'cut-off' }])).toBe(
      "This version was your fix pass, and it still has contrast and cut-off text the person would see. Fix only those findings in one more update of this artifact: it is your last pass, and what it leaves is shown on the artifact's card. Leave the other findings as they are.",
    );
    expect(passInstruction('last', [{ kind: 'contrast' }])).toBe(LAST_PASS_TEXT);
    expect(foldedVersionNote(3)).toContain('the person gets version 3 for this message. Use base 3');
  });

  it("the render check's words follow the pass; the older fixPass flag is a later pass", () => {
    const result = { pictures: [], findings: [{ kind: 'contrast' as const, text: 'Contrast: 1:1 on the eyebrow.' }], ms: 1 };
    expect(renderCheckText(1, result, { seesImages: false }).text).toContain(FIRST_PASS_ASK);
    expect(renderCheckText(1, result, { seesImages: false, pass: 'fix' }).text).toContain('Fix only that finding in one more update');
    expect(renderCheckText(1, result, { seesImages: false, pass: 'last' }).text).toContain(LAST_PASS_TEXT);
    expect(renderCheckText(1, result, { seesImages: false, fixPass: true }).text).toContain(LAST_PASS_TEXT);
    expect(renderCheckText(1, { ...result, findings: [] }, { seesImages: false, pass: 'fix' }).text).not.toContain('pass');
  });
});
