import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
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
});
