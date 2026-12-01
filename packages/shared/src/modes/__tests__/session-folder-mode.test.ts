/**
 * ART-04: a mode whose edit group is `folder: 'session'` writes only in the session's own folder, and
 * each of its turns names that folder in `<session_folder>`. Since ART-26 (#259) UI Designer makes
 * html artifacts instead, so no built-in mode writes there: only a mode file can ask for it.
 */
import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { PromptBuilder, formatSessionFolder } from '../../agent/core/prompt-builder.ts';
import { getSessionPath } from '../../sessions/storage.ts';
import { getAllModes, getModeBySlug } from '../index.ts';
import { sessionFolderEditOptions, type ModeConfig } from '../types.ts';

describe('the session folder block (ART-04)', () => {
  const root = '/data/workspaces/ws1';
  const builder = () => new PromptBuilder({ workspace: { id: 'w', name: 'w', rootPath: root }, session: { id: '260119-quick-fox', workingDirectory: '/work/app' } } as never);

  it('is in each turn of a session-folder mode, with the session folder in forward slashes', () => {
    const b = builder();
    const groups: ModeConfig['groups'] = ['read', ['edit', { fileRegex: '^ui-preview/[^/]+\\.html$', folder: 'session' }]];
    b.setCurrentModeProvider(() => ({ slug: 'my-previews', name: 'My previews', groups }));
    const text = b.buildVolatileContextParts({}).join('\n');
    const folder = getSessionPath(root, '260119-quick-fox');
    expect(folder).toBe(join(root, 'sessions', '260119-quick-fox'));
    expect(text).toContain(`<session_folder>\n${folder.replaceAll('\\', '/')}/\n`);
    expect(text).toContain('relative paths land in the person\'s folder and are refused');
  });

  it('is in no other mode\'s turn', () => {
    for (const slug of ['code', 'ask', 'architect', 'docs-extractor', 'db-architect', 'ui-designer']) {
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

  it('no built-in mode writes in the session folder: UI Designer makes artifacts (ART-26)', () => {
    expect(getAllModes().filter(m => sessionFolderEditOptions(m)).map(m => m.slug)).toEqual([]);
  });
});
