import { describe, expect, it } from 'bun:test';
import type { PiIgnoreResultFilter } from '../../shared/src/agent/backend/pi/protocol.ts';
import { applyIgnoreResultFilter } from './ignore-result-filter.ts';

const filter = (kind: PiIgnoreResultFilter['kind'], baseDir = '/p'): PiIgnoreResultFilter => ({
  snapshot: {
    projectRoot: '/p',
    sources: [{ label: '.nexgileignore', global: false, content: 'secrets/\n*.key\n' }],
    exemptRoots: [],
    internalPaths: [],
    protectedNames: ['.nexgile'],
    nocase: false,
  },
  kind,
  baseDir,
});

describe('applyIgnoreResultFilter (Pi grep / find / ls results, E6-4)', () => {
  it('drops grep matches in ignored files and notes how many were hidden', () => {
    const result = applyIgnoreResultFilter({
      content: [{ type: 'text', text: 'src/a.ts:1: token\nsecrets/t.txt:2: token\nid.key:1: token' }],
      details: undefined,
    }, filter('grep'));
    expect(result.content[0]).toEqual({ type: 'text', text: 'src/a.ts:1: token\n\n[2 results hidden: excluded by the agent ignore files]' });
  });

  it('drops find paths and ls entries', () => {
    const find = applyIgnoreResultFilter({ content: [{ type: 'text', text: 'secrets/\nsecrets/t.txt\nsrc/a.ts' }] }, filter('paths'));
    expect((find.content[0] as { text: string }).text).toStartWith('src/a.ts\n\n[2 results hidden');
    const ls = applyIgnoreResultFilter({ content: [{ type: 'text', text: 'a.key\nsecrets/' }] }, filter('entries'));
    expect((ls.content[0] as { text: string }).text).toBe('No files found\n\n[2 results hidden: excluded by the agent ignore files]');
  });

  it('returns the same object when nothing is hidden', () => {
    const result = { content: [{ type: 'text', text: 'src/a.ts' }] };
    expect(applyIgnoreResultFilter(result, filter('paths'))).toBe(result);
  });
});
