import { afterAll, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFindToolDefinition } from '@earendil-works/pi-coding-agent';
import { createFindTool, fdArgs, locateFd } from './windows-find';

describe("fd's arguments for the find tool", () => {
  const options = { ignore: ['**/node_modules/**', '**/.git/**'], limit: 1000, insideGitRepo: false };

  it('keeps a recursive pattern as written (Pi turned `**/*` into `**[/\\]*`, which matched nothing)', () => {
    const args = fdArgs('**/*', 'C:\\work\\demo', options);
    expect(args.slice(-3)).toEqual(['--', '**/*', 'C:\\work\\demo']);
    expect(args).toContain('--full-path');
    expect(args.join(' ')).not.toContain('[/\\]');
  });

  it("anchors a folder pattern under any folder, as Pi does, and leaves a file-name pattern alone", () => {
    expect(fdArgs('src/**/*.js', 'C:\\work', options).slice(-2)).toEqual(['**/src/**/*.js', 'C:\\work']);
    const names = fdArgs('*.ts', 'C:\\work', options);
    expect(names).not.toContain('--full-path');
    expect(names.slice(-2)).toEqual(['*.ts', 'C:\\work']);
  });

  it("excludes the folders Pi asks to ignore, and reads .gitignore outside git only on request", () => {
    const args = fdArgs('*.ts', 'C:\\work', options);
    expect(args.join(' ')).toContain('--exclude node_modules --exclude .git');
    expect(args).toContain('--no-require-git');
    expect(fdArgs('*.ts', 'C:\\work', { ...options, insideGitRepo: true })).not.toContain('--no-require-git');
  });
});

describe('where fd is', () => {
  it("prefers Pi's own copy, then PATH, else none", () => {
    const own = join('C:\\agent', 'bin', 'fd.exe');
    const onPath = join('C:\\tools', 'fd.exe');
    expect(locateFd(path => path === own || path === onPath, { PATH: 'C:\\tools' }, 'C:\\agent')).toBe(own);
    expect(locateFd(path => path === onPath, { PATH: `C:\\x;C:\\tools` }, 'C:\\agent')).toBe(onPath);
    expect(locateFd(() => false, { PATH: 'C:\\tools' }, 'C:\\agent')).toBeNull();
  });
});

// The real tools, on a Windows machine where Pi has fd
const fdHere = process.platform === 'win32' && locateFd() !== null;
describe.skipIf(!fdHere)('find on Windows', () => {
  const root = mkdtempSync(join(tmpdir(), 'nexgile-find-'));
  mkdirSync(join(root, 'src', 'lib'), { recursive: true });
  writeFileSync(join(root, 'package.json'), '{}');
  writeFileSync(join(root, 'src', 'server.js'), '');
  writeFileSync(join(root, 'src', 'lib', 'store.js'), '');
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const text = (result: { content: Array<{ type: string; text?: string }> }) => result.content.map(part => part.text ?? '').join('');
  const run = (tool: ReturnType<typeof createFindTool>, pattern: string) =>
    tool.execute('t', { pattern, path: root }, undefined, undefined, { cwd: root } as any).then(text);

  it("finds files under folders, where Pi's own tool found none", async () => {
    expect(await run(createFindToolDefinition(root), '**/*.js')).toBe('No files found matching pattern');
    const found = (await run(createFindTool(root), '**/*.js')).split('\n').sort();
    expect(found).toEqual(['src/lib/store.js', 'src/server.js']);
    expect((await run(createFindTool(root), 'src/lib/*.js'))).toBe('src/lib/store.js');
  });

  it("still answers a file-name pattern with Pi's own tool", async () => {
    expect(await run(createFindTool(root), 'package.json')).toBe('package.json');
  });
});
