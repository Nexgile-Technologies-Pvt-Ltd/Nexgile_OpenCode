import { describe, expect, it } from 'bun:test';
import type { ProjectLibraryEntry } from '../library.ts';
import { deliverableName, deliveredRows, formatDeliverableSize } from '../deliverables.ts';

function entry(over: Partial<ProjectLibraryEntry> & { id: string; name: string }): ProjectLibraryEntry {
  return {
    kind: 'file',
    origin: 'produced',
    copiedAt: 1,
    sizeBytes: 10,
    fileCount: 1,
    version: 1,
    absolutePath: `/ws/projects/p/assets/${over.name}`,
    ...over,
  };
}

describe('deliveredRows', () => {
  const library = [
    entry({ id: 'a', name: 'summary.md', source: '/wt/docs/summary.md', threadId: 't1', sizeBytes: 2048 }),
    entry({ id: 'b', name: 'page.html', source: '/wt/page.html', threadId: 't1' }),
    entry({ id: 'c', name: 'chart.png', source: '/wt/chart.png', threadId: 't1' }),
    entry({ id: 'other', name: 'chart-2.png', source: '/wt/chart.png', threadId: 't2' }),
  ];

  it('builds one row per delivered file from the recorded copies', () => {
    const rows = deliveredRows({
      delivered: ['docs/summary.md', 'page.html', 'chart.png'],
      deliveredCopies: [
        { file: 'docs/summary.md', libraryId: 'a' },
        { file: 'page.html', libraryId: 'b' },
        { file: 'chart.png', libraryId: 'c' },
      ],
    }, 't1', library);
    expect(rows.map((row) => [row.name, row.missing, row.libraryId])).toEqual([
      ['summary.md', false, 'a'],
      ['page.html', false, 'b'],
      ['chart.png', false, 'c'],
    ]);
    expect(rows[0]!.sizeBytes).toBe(2048);
    expect(rows[0]!.path).toBe('/ws/projects/p/assets/summary.md');
  });

  it('matches an older report (no recorded copies) by the thread and the file it came from', () => {
    const rows = deliveredRows({ delivered: ['docs/summary.md', 'chart.png'] }, 't1', library);
    expect(rows.map((row) => row.libraryId)).toEqual(['a', 'c']);
  });

  it('matches Windows paths', () => {
    const rows = deliveredRows({ delivered: ['docs\\summary.md'] }, 't1', [
      entry({ id: 'w', name: 'summary.md', source: 'C:\\wt\\docs\\summary.md', threadId: 't1' }),
    ]);
    expect(rows[0]!.libraryId).toBe('w');
  });

  it('marks a delivered file whose copy is gone, or was never made, as missing', () => {
    const rows = deliveredRows({
      delivered: ['gone.md', 'never.md'],
      deliveredCopies: [{ file: 'gone.md', libraryId: 'removed' }],
    }, 't1', library);
    expect(rows).toEqual([
      { key: 'gone.md', file: 'gone.md', name: 'gone.md', missing: true },
      { key: 'never.md', file: 'never.md', name: 'never.md', missing: true },
    ]);
  });

  it('lists each delivered file once', () => {
    expect(deliveredRows({ delivered: ['page.html', 'page.html'] }, 't1', library)).toHaveLength(1);
  });

  it('has no rows for a report that delivered nothing', () => {
    expect(deliveredRows({}, 't1', library)).toEqual([]);
  });
});

describe('deliverableName', () => {
  it('takes the name from POSIX and Windows paths', () => {
    expect(deliverableName('out/summary.md')).toBe('summary.md');
    expect(deliverableName('C:\\out\\page.html')).toBe('page.html');
  });
});

describe('formatDeliverableSize', () => {
  it('reads as the Library does', () => {
    expect(formatDeliverableSize(512)).toBe('512 B');
    expect(formatDeliverableSize(2048)).toBe('2.0 KB');
    expect(formatDeliverableSize(3 * 1024 * 1024)).toBe('3.0 MB');
  });
});

describe('deliveredRows with versions (ART-03)', () => {
  const versioned = entry({
    id: 'v', name: 'report.md', source: '/wt/report.md', threadId: 't1', sizeBytes: 30, version: 3,
    versionList: [
      { n: 1, copiedAt: 1, size: 10, path: '/ws/projects/p/library-versions/v/v1/report.md', current: false },
      { n: 3, copiedAt: 3, size: 30, path: '/ws/projects/p/assets/report.md', current: true },
    ],
  });

  it('opens the version the report delivered while a later one is current', () => {
    const [row] = deliveredRows(
      { delivered: ['report.md'], deliveredCopies: [{ file: 'report.md', libraryId: 'v', version: 1 }] }, 't1', [versioned]);
    expect(row).toMatchObject({ path: '/ws/projects/p/library-versions/v/v1/report.md', sizeBytes: 10, version: 1, superseded: true, missing: false });
  });

  it('opens the current copy when the report delivered the current version', () => {
    const [row] = deliveredRows(
      { delivered: ['report.md'], deliveredCopies: [{ file: 'report.md', libraryId: 'v', version: 3 }] }, 't1', [versioned]);
    expect(row).toMatchObject({ path: '/ws/projects/p/assets/report.md', version: 3, missing: false });
    expect(row?.superseded).toBeUndefined();
  });

  it('is missing when the delivered version was pruned', () => {
    const [row] = deliveredRows(
      { delivered: ['report.md'], deliveredCopies: [{ file: 'report.md', libraryId: 'v', version: 2 }] }, 't1', [versioned]);
    expect(row).toMatchObject({ missing: true, version: 2 });
    expect(row?.path).toBeUndefined();
  });
});
