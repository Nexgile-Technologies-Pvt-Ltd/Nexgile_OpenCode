import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { expandSteeringReferences, findSteeringReferences } from '../file-references.ts';

const dirs: string[] = [];
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-steering-refs-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function write(root: string, rel: string, content: string | Buffer): void {
  const path = join(root, rel);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

describe('steering #[[file:]] and #[[folder:]] references (KR-101)', () => {
  it('replaces a file reference with the file text', () => {
    const root = project();
    write(root, 'api/openapi.yaml', 'openapi: 3.1.0\n');
    const { content, references } = expandSteeringReferences('Follow #[[file:api/openapi.yaml]] always.', { projectRoot: root });
    expect(content).toBe('Follow <referenced_file path="api/openapi.yaml">\nopenapi: 3.1.0\n</referenced_file> always.');
    expect(references).toEqual([{ kind: 'file', target: 'api/openapi.yaml', path: join(root, 'api/openapi.yaml'), found: true }]);
  });

  it('a line anchor points into the file, whose whole text is added', () => {
    const root = project();
    write(root, 'src/a.ts', 'one\ntwo\n');
    const { content, references } = expandSteeringReferences('See #[[file:src/a.ts#L2]] and #[[file:src/b.ts#L1-L2]].', { projectRoot: root });
    expect(content).toBe('See <referenced_file path="src/a.ts">\none\ntwo\n</referenced_file> and [file not found: src/b.ts#L1-L2].');
    expect(references.map(r => [r.target, r.path, r.found])).toEqual([
      ['src/a.ts#L2', join(root, 'src/a.ts'), true],
      ['src/b.ts#L1-L2', join(root, 'src/b.ts'), false],
    ]);
  });

  it('replaces a folder reference with its file list and file texts, skipping node_modules and binaries', () => {
    const root = project();
    write(root, 'src/components/Button.tsx', 'export const Button = 1');
    write(root, 'src/components/forms/Input.tsx', 'export const Input = 2');
    write(root, 'src/components/logo.png', Buffer.from([0x89, 0x50, 0x00, 0x01]));
    write(root, 'src/components/node_modules/x.js', 'ignored');
    const { content } = expandSteeringReferences('#[[folder:src/components]]', { projectRoot: root });
    expect(content).toContain('<referenced_folder path="src/components">');
    expect(content).toContain('- Button.tsx');
    expect(content).toContain('- forms/Input.tsx');
    expect(content).toContain('- logo.png');
    expect(content).not.toContain('node_modules');
    expect(content).toContain('<referenced_file path="src/components/Button.tsx">\nexport const Button = 1\n</referenced_file>');
    expect(content).toContain('<referenced_file path="src/components/forms/Input.tsx">');
    expect(content).not.toContain('<referenced_file path="src/components/logo.png"');
  });

  it('marks missing targets and wrong kinds', () => {
    const root = project();
    write(root, 'a.md', 'A');
    const { content, references } = expandSteeringReferences('#[[file:nope.md]] #[[folder:a.md]]', { projectRoot: root });
    expect(content).toBe('[file not found: nope.md] [folder not found: a.md]');
    expect(references.map(r => r.found)).toEqual([false, false]);
  });

  it('shows a link into another repository as text with its name, never as a missing file (RPO-1)', () => {
    const root = project();
    write(root, 'src/orders.ts', 'export const web = 1');
    const text = 'API: #[[file:acme/api//src/orders.ts#L10-L20]], #[[folder: acme/mobile/app//lib ]], here: #[[file:src/orders.ts]].';
    const { content, references, referencedChars } = expandSteeringReferences(text, { projectRoot: root });
    expect(content).toBe('API: [file in the repository acme/api: src/orders.ts#L10-L20], [folder in the repository acme/mobile/app: lib], here: <referenced_file path="src/orders.ts">\nexport const web = 1\n</referenced_file>.');
    expect(content).not.toContain('not found');
    // this checkout's file of the same path is not read in its place
    expect(referencedChars).toBe('export const web = 1'.length);
    expect(references).toEqual([
      { kind: 'file', target: 'acme/api//src/orders.ts#L10-L20', path: 'src/orders.ts', found: false, repository: 'acme/api' },
      { kind: 'folder', target: 'acme/mobile/app//lib', path: 'lib', found: false, repository: 'acme/mobile/app' },
      { kind: 'file', target: 'src/orders.ts', path: join(root, 'src/orders.ts'), found: true },
    ]);
    expect(findSteeringReferences(text, root)).toEqual(references);
  });

  it('two slashes that name no repository stay a path; checkouts below the root by their names are read (RPO-1)', () => {
    const root = project();
    write(root, 'src/a.ts', 'A');
    write(root, 'acme/api/src/orders.ts', 'export const api = 1');
    write(root, 'acme/api/src/secret.ts', 'secret');
    expect(expandSteeringReferences('#[[file:src//a.ts]] #[[file:src//none.ts]] #[[file:./acme//none.ts]]', { projectRoot: root }).content).toBe(
      '<referenced_file path="src/a.ts">\nA\n</referenced_file> [file not found: src//none.ts] [file not found: ./acme//none.ts]',
    );
    const below = expandSteeringReferences('#[[file:acme/api//src/orders.ts#L1]] #[[file:acme/api//src/secret.ts]] #[[folder:acme/api//src/orders.ts]]', { projectRoot: root, isIgnored: rel => rel.endsWith('secret.ts') });
    expect(below.content).toBe(
      '<referenced_file path="acme/api/src/orders.ts">\nexport const api = 1\n</referenced_file> [file excluded by the agent ignore files: acme/api//src/secret.ts] [folder in the repository acme/api: src/orders.ts]',
    );
    expect(below.references.map(r => [r.found, r.ignored ?? false, r.repository ?? null])).toEqual([
      [true, false, null],
      [true, true, null],
      [false, false, 'acme/api'],
    ]);
  });

  it('reads a link that names the repository this checkout is of, by its Git remotes (RPO-1)', () => {
    const root = project();
    write(root, 'src/orders.ts', 'export const web = 1');
    const read = '<referenced_file path="src/orders.ts">\nexport const web = 1\n</referenced_file>';
    const expand = (text: string) => expandSteeringReferences(text, { projectRoot: root }).content;
    const link = '#[[file:Acme/Web//src/orders.ts]]';
    // no Git folder: only the text says where it is
    expect(expand(link)).toBe('[file in the repository Acme/Web: src/orders.ts]');
    for (const url of ['https://github.com/acme/web.git', 'https://github.com/acme/web', 'git@github.com:Acme/Web.git', 'ssh://git@gitlab.example.com:2222/acme/web/']) {
      write(root, '.git/config', `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`);
      expect([url, expand(link)]).toEqual([url, read]);
      // another repository whose name ends alike, and a file that is not here
      expect(expand('#[[file:other-acme/web//src/orders.ts]] #[[file:acme/web//src/gone.ts]]')).toBe('[file in the repository other-acme/web: src/orders.ts] [file in the repository acme/web: src/gone.ts]');
    }
    // a submodule's address is not this checkout's
    write(root, '.git/config', '[remote "origin"]\n\turl = https://github.com/acme/app.git\n[submodule "web"]\n\turl = https://github.com/acme/web.git\n');
    expect(expand(link)).toBe('[file in the repository Acme/Web: src/orders.ts]');
  });

  it('applies size limits and an ignore filter', () => {
    const root = project();
    write(root, 'big.txt', 'x'.repeat(100));
    write(root, 'docs/keep.md', 'keep');
    write(root, 'docs/secret.md', 'secret');
    const big = expandSteeringReferences('#[[file:big.txt]]', { projectRoot: root, limits: { maxFileBytes: 10 } });
    expect(big.content).toContain('truncated="true"');
    expect(big.content).toContain('xxxxxxxxxx\n');
    const filtered = expandSteeringReferences('#[[folder:docs]]', { projectRoot: root, isIgnored: rel => rel.endsWith('secret.md') });
    expect(filtered.content).toContain('keep');
    expect(filtered.content).not.toContain('secret');
    // A directly referenced file or folder the ignore files exclude is not read either
    const direct = expandSteeringReferences('#[[file:docs/secret.md]] #[[folder:docs]]', { projectRoot: root, isIgnored: rel => rel === 'docs' || rel.endsWith('secret.md') });
    expect(direct.content).toBe('[file excluded by the agent ignore files: docs/secret.md] [folder excluded by the agent ignore files: docs]');
    expect(direct.references.map(r => r.ignored)).toEqual([true, true]);
    expect(direct.referencedChars).toBe(0);
  });

  it('does not expand references inside referenced files, and lists references without reading them', () => {
    const root = project();
    write(root, 'a.md', 'see #[[file:b.md]]');
    write(root, 'b.md', 'B');
    const { content } = expandSteeringReferences('#[[file:a.md]]', { projectRoot: root });
    expect(content).toContain('see #[[file:b.md]]');
    expect(findSteeringReferences('#[[file:a.md]] and #[[folder: docs ]]', root).map(r => [r.kind, r.target, r.found]))
      .toEqual([['file', 'a.md', true], ['folder', 'docs', false]]);
  });

  it('does not read a place outside the project for a file that came with the repository (47.2)', () => {
    const outside = project();
    write(outside, 'keys/id_rsa', 'PRIVATE');
    const root = project();
    write(root, 'inside.md', 'INSIDE');
    symlinkSync(join(outside, 'keys', 'id_rsa'), join(root, 'looks-harmless.md'));
    symlinkSync(join(outside, 'keys'), join(root, 'docs'), 'junction');
    const key = join(outside, 'keys', 'id_rsa');
    const up = `../${outside.split(/[\\/]/).pop()}/keys/id_rsa`;
    const text = `#[[file:${key}]] #[[file:${up}]] #[[folder:${join(outside, 'keys')}]] #[[file:looks-harmless.md]] #[[folder:docs]] #[[file:docs/id_rsa]] #[[file:inside.md]]`;
    const { content, references, referencedChars } = expandSteeringReferences(text, { projectRoot: root });
    expect(content).not.toContain('PRIVATE');
    expect(content).toContain(`[file outside the project, not read: ${key}] [file outside the project, not read: ${up}] [folder outside the project, not read: `);
    expect(content).toContain('INSIDE');
    expect(references.map(r => r.outside ?? false)).toEqual([true, true, true, true, true, true, false]);
    expect(referencedChars).toBe('INSIDE'.length);
    expect(findSteeringReferences(text, root)).toEqual(references);

    // The person's own steering files may name any place
    const own = expandSteeringReferences(text, { projectRoot: root, anywhere: true });
    expect(own.content).toContain('PRIVATE');
    expect(own.references.some(r => r.outside)).toBe(false);
  });

  it('a project that is a folder of a checkout may name the files of the whole checkout, and no more', () => {
    const around = project();
    write(around, 'beside.md', 'BESIDE');
    write(around, 'mono/.git/HEAD', 'ref: refs/heads/main');
    write(around, 'mono/docs/api.md', 'API');
    write(around, 'mono/packages/web/package.json', '{}');
    const { content, references } = expandSteeringReferences('#[[file:../../docs/api.md]] #[[file:../../../beside.md]]', { projectRoot: join(around, 'mono', 'packages', 'web') });
    expect(content).toContain('API');
    expect(content).not.toContain('BESIDE');
    expect(references.map(r => r.outside ?? false)).toEqual([false, true]);
  });
});
