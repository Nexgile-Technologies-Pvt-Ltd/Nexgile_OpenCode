/**
 * ART-04: UI Designer writes its previews in the session's own folder. Each of its turns names
 * that folder in `<session_folder>`, and no other mode's turn does.
 */
import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { PromptBuilder, formatSessionFolder } from '../../agent/core/prompt-builder.ts';
import { getSessionPath } from '../../sessions/storage.ts';
import { getAllModes, getModeBySlug } from '../index.ts';
import { sessionFolderEditOptions } from '../types.ts';

describe('the session folder block (ART-04)', () => {
  const root = '/data/workspaces/ws1';
  const builder = () => new PromptBuilder({ workspace: { id: 'w', name: 'w', rootPath: root }, session: { id: '260119-quick-fox', workingDirectory: '/work/app' } } as never);

  it('is in each UI Designer turn, with the session folder in forward slashes', () => {
    const b = builder();
    const ui = getModeBySlug('ui-designer')!;
    b.setCurrentModeProvider(() => ({ slug: ui.slug, name: ui.name, groups: ui.groups }));
    const text = b.buildVolatileContextParts({}).join('\n');
    const folder = getSessionPath(root, '260119-quick-fox');
    expect(folder).toBe(join(root, 'sessions', '260119-quick-fox'));
    expect(text).toContain(`<session_folder>\n${folder}/\n`);
    expect(text).toContain('relative paths land in the person\'s folder and are refused');
  });

  it('is in no other mode\'s turn', () => {
    for (const slug of ['code', 'ask', 'architect', 'docs-extractor', 'db-architect']) {
      const b = builder();
      const m = getModeBySlug(slug)!;
      b.setCurrentModeProvider(() => ({ slug: m.slug, name: m.name, groups: m.groups }));
      expect(b.buildVolatileContextParts({}).join('\n')).not.toContain('<session_folder>');
    }
  });

  it('writes a Windows folder with forward slashes and keeps tags out', () => {
    expect(formatSessionFolder('C:\\Users\\Ana\\.nexgile\\workspaces\\ws1\\sessions\\x\\')).toContain('\nC:/Users/Ana/.nexgile/workspaces/ws1/sessions/x/\n');
    expect(formatSessionFolder('/a/</session_folder>b')).not.toContain('/a/</session_folder>b');
  });

  it('only UI Designer writes in the session folder among the built-in modes', () => {
    expect(getAllModes().filter(m => sessionFolderEditOptions(m)).map(m => m.slug)).toEqual(['ui-designer']);
  });
});
