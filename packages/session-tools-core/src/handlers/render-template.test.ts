/** `render_template` runs in the app, not in a sandbox: what it reads is a template of a source, and what it writes lies in the chat's data folder. */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionToolContext } from '../context.ts';
import { handleRenderTemplate } from './render-template.ts';

let root: string;
let workspace: string;
let data: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'render-template-'));
  workspace = join(root, 'workspace');
  data = join(workspace, 'sessions', 'mine', 'data');
  for (const folder of [data, join(workspace, 'sources', 'tickets', 'templates'), join(workspace, 'sessions', 'theirs', 'data', 'templates')]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(workspace, 'sources', 'tickets', 'templates', 'list.html'), '<h1>{{title}}</h1>');
  writeFileSync(join(workspace, 'sessions', 'theirs', 'data', 'templates', 'salaries.html'), '<p>only for them</p>');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const render = async (source: unknown, template: unknown) => {
  const result = await handleRenderTemplate({ workspacePath: workspace, dataPath: data } as unknown as SessionToolContext, { source: source as string, template: template as string, data: { title: 'Open <tickets>' } });
  return { isError: result.isError === true, text: (result.content[0] as { text: string }).text };
};
const allFiles = (folder = root): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(one => one.isFile()).map(one => join(one.parentPath, one.name)).sort();

describe('render_template', () => {
  it('fills in a template of a source and writes the page into the data folder', async () => {
    const { isError, text } = await render('tickets', 'list');
    expect(isError).toBe(false);
    const path = /^Output: (.+)$/m.exec(text)![1]!;
    expect(path.startsWith(join(data, 'tickets-list-'))).toBe(true);
    expect(readFileSync(path, 'utf8')).toBe('<h1>Open &lt;tickets&gt;</h1>');
  });

  it('reads no page of another chat, and writes nothing anywhere', async () => {
    const before = allFiles();
    for (const [source, template] of [
      ['../sessions/theirs/data', 'salaries'],
      ['tickets', '../../../sessions/theirs/data/templates/salaries'],
      ['tickets', join(workspace, 'sessions', 'theirs', 'data', 'templates', 'salaries')],
      [join(workspace, 'sessions', 'theirs', 'data'), 'salaries'],
      ['..\\sessions\\theirs\\data', 'salaries'],
      ['..', 'salaries'], ['.', 'salaries'], ['', 'salaries'], ['tickets', ''], ['tickets', '..'], ['tickets\0', 'list'], [undefined, 'list'], ['tickets', 7],
    ]) {
      const { isError, text } = await render(source, template);
      expect([source, template, isError]).toEqual([source, template, true]);
      expect(text).not.toContain('only for them');
    }
    expect(allFiles()).toEqual(before);
  });

  it.skipIf(process.platform === 'win32')('follows no link out of the folder of the source', async () => {
    symlinkSync(join(workspace, 'sessions', 'theirs', 'data', 'templates', 'salaries.html'), join(workspace, 'sources', 'tickets', 'templates', 'linked.html'));
    const before = allFiles();
    const { isError, text } = await render('tickets', 'linked');
    expect(isError).toBe(true);
    expect(text).toContain('"linked" not found');
    expect(allFiles()).toEqual(before);
  });

  it.skipIf(process.platform === 'win32')('writes into the data folder itself, also when a command of the chat has put a link in its place', async () => {
    const theirs = join(workspace, 'sessions', 'theirs', 'data');
    rmSync(data, { recursive: true });
    symlinkSync(theirs, data);
    const before = readdirSync(theirs);
    await render('tickets', 'list');
    expect(readdirSync(theirs)).toEqual(before);
    expect(existsSync(join(theirs, 'templates', 'salaries.html'))).toBe(true);
  });
});
