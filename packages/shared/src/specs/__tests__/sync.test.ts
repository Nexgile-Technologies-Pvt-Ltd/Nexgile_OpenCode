import { describe, expect, it } from 'bun:test';
import { applySyncFiles, buildSyncFilesPrompt, parseSyncFilesReply } from '../sync.ts';
import { parseTasksMd } from '../tasks-md.ts';

const MD = `# Implementation Plan

- [ ] 1. Models
  - _Files: src/models.ts_
- [ ] 2. API
  - [ ] 2.1 Routes
  - [ ] 2.2 Handlers
- [x] 3. Docs
`;

describe('Sync Files', () => {
  const parsed = parseTasksMd(MD);

  it('asks about every unfinished leaf only', () => {
    const p = buildSyncFilesPrompt({ specName: 'notes', specDir: '.nexgile/specs/notes', parsed })!;
    expect(p).toContain('- 1: 1 Models');
    expect(p).toContain('Files: src/models.ts');
    expect(p).toContain('- 2.1: 2.1 Routes');
    expect(p).not.toContain('3 Docs');
    expect(p).toContain('do not edit tasks.md');
    expect(buildSyncFilesPrompt({ specName: 'n', specDir: 'd', parsed: parseTasksMd('- [x] 1. A\n') })).toBeNull();
  });

  it('parses the verdict and drops unknown ids', () => {
    const v = parseSyncFilesReply('I checked.\n```json\n{"done": ["1", "2.1", "99"], "partial": ["2.2", "1"], "notes": {"1": "src/models.ts has Note", "x": "?"}}\n```', parsed);
    expect(v).toEqual({ done: ['1', '2.1'], partial: ['2.2'], notes: { '1': 'src/models.ts has Note' } });
    expect(parseSyncFilesReply('no json here', parsed)).toBeNull();
    expect(parseSyncFilesReply('{"done": ["2.2"]}', parsed)!.done).toEqual(['2.2']);
  });

  it('marks implemented tasks and rolls parents up, never un-checking', () => {
    const r1 = applySyncFiles(MD, ['1', '2.1']);
    expect(r1.marked).toEqual(['1', '2.1']);
    expect(r1.markdown).toContain('- [x] 1. Models');
    expect(r1.markdown).toContain('- [-] 2. API');
    const r2 = applySyncFiles(r1.markdown, ['2.2']);
    expect(r2.marked).toEqual(['2', '2.2']);
    expect(r2.markdown).toContain('- [x] 2. API');
    expect(applySyncFiles(MD, ['2']).marked).toEqual(['2', '2.1', '2.2']);
    expect(applySyncFiles(MD, []).markdown).toBe(MD);
  });
});
