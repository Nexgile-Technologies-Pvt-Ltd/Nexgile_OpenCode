import { afterEach, describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { analyzeProject, buildSteeringGenerationPrompt, generateSteeringDocs, readmeSummary } from '../generate.ts';

const dirs: string[] = [];
function project(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-steering-gen-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function write(root: string, rel: string, content: string): void {
  const path = join(root, rel);
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

function nodeProject(): string {
  const root = project();
  write(root, 'package.json', JSON.stringify({
    name: 'acme-shop',
    description: 'An online shop for widgets',
    scripts: { dev: 'vite', build: 'vite build', test: 'vitest run', release: 'x' },
    dependencies: { react: '^19', zod: '^3' },
    devDependencies: { vite: '^6', vitest: '^3', typescript: '^5' },
  }));
  write(root, 'bun.lock', '');
  write(root, 'README.md', '# Acme\n\n[![ci](x)](y)\n\nAcme sells widgets to small businesses.\n');
  write(root, 'src/App.tsx', 'export {}');
  write(root, 'src/components/Cart.tsx', 'export {}');
  write(root, 'src/util.ts', 'export {}');
  write(root, 'tests/cart.test.ts', 'export {}');
  write(root, 'node_modules/react/index.js', 'ignored');
  return root;
}

describe('analyzeProject', () => {
  it('reads manifests, scripts, languages and layout', () => {
    const a = analyzeProject(nodeProject());
    expect(a.name).toBe('acme-shop');
    expect(a.description).toBe('An online shop for widgets');
    expect(a.readmeExcerpt).toBe('Acme sells widgets to small businesses.');
    expect(a.frameworks).toEqual(['React', 'TypeScript compiler', 'Vite', 'Vitest', 'Zod']);
    expect(a.packageManager).toBe('bun');
    expect(a.languages[0]).toEqual({ language: 'TypeScript', files: 4 });
    expect(a.commands.map(c => c.name)).toEqual(['dev', 'build', 'test', 'release']);
    expect(a.topLevel.find(e => e.name === 'src')).toEqual({ name: 'src', type: 'dir', files: 3 });
    expect(a.topLevel.some(e => e.name === 'node_modules')).toBe(false);
    expect(a.tree).toContain('src/');
    expect(a.tree).toContain('  components/');
  });

  it('counts sources in deep folders: a Java repository of many services is a Java project', () => {
    const root = project();
    for (const service of ['orders', 'seats', 'fares']) {
      write(root, `services/${service}/src/main/java/com/example/rail/${service}/controller/Api.java`, 'class Api {}');
      write(root, `services/${service}/src/main/java/com/example/rail/${service}/service/impl/Work.java`, 'class Work {}');
    }
    write(root, 'site/menu.js', '');
    expect(analyzeProject(root).languages).toEqual([{ language: 'Java', files: 6 }, { language: 'JavaScript', files: 1 }]);
  });

  it('reads what the packages of a monorepo are built with, those of pnpm-workspace.yaml and of "workspaces"', () => {
    const root = project();
    write(root, 'package.json', JSON.stringify({ name: 'mill', workspaces: ['apps/*', '../outside'], devDependencies: { prettier: '^3' } }));
    write(root, 'pnpm-workspace.yaml', "packages:\n  - 'packages/server'\n  # - 'packages/left-out'\n  - '!packages/old'\n");
    write(root, 'apps/shop/package.json', JSON.stringify({ dependencies: { react: '^19' } }));
    write(root, 'packages/server/package.json', JSON.stringify({ dependencies: { '@hapi/hapi': '^21' } }));
    write(root, 'packages/left-out/package.json', JSON.stringify({ dependencies: { vue: '^3' } }));
    write(root, 'packages/old/package.json', '{ not json');
    const a = analyzeProject(root);
    expect(a.frameworks).toEqual(['Prettier', 'React', 'hapi']);
    expect(a.workspaces).toEqual(['apps/*', '../outside', 'packages/server', '!packages/old']);
    write(root, 'pnpm-workspace.yaml', 'packages: [unclosed');
    expect(analyzeProject(root).frameworks).toEqual(['Prettier', 'React']);
  });

  it('reads Python projects', () => {
    const root = project();
    write(root, 'pyproject.toml', '[project]\nname = "ml-tool"\ndescription = "Trains models"\ndependencies = ["fastapi>=0.1", "pydantic"]\n');
    write(root, 'app/main.py', 'x = 1');
    const a = analyzeProject(root);
    expect(a.name).toBe('ml-tool');
    expect(a.frameworks).toContain('FastAPI');
    expect(a.frameworks).toContain('Pydantic');
    expect(a.languages[0]?.language).toBe('Python');
  });

  it('summarizes a README', () => {
    expect(readmeSummary('# T\n\n<p>x</p>\n\nFirst   real\nparagraph.\n\nSecond.')).toBe('First real paragraph.');
    expect(readmeSummary('# Only a title')).toBeUndefined();
    // a table of contents says nothing of the purpose; a list of what the product does does
    expect(readmeSummary('# T\n\n- [Install](#install)\n  - [On Linux](#on-linux)\n1. [License](#license)\n\nMills flour for bakeries.')).toBe('Mills flour for bakeries.');
    expect(readmeSummary('# T\n\n- [Flour](x) of three kinds\n- Bread')).toBe('- [Flour](x) of three kinds - Bread');
  });
});

describe('generateSteeringDocs (KR-96)', () => {
  it('writes product.md, tech.md and structure.md with inclusion: always', () => {
    const root = nodeProject();
    const result = generateSteeringDocs(root);
    const dir = join(root, '.nexgile', 'steering');
    expect(result.written).toEqual(['product', 'tech', 'structure'].map(n => join(dir, `${n}.md`)));
    const product = readFileSync(join(dir, 'product.md'), 'utf-8');
    const tech = readFileSync(join(dir, 'tech.md'), 'utf-8');
    const structure = readFileSync(join(dir, 'structure.md'), 'utf-8');
    for (const doc of [product, tech, structure]) expect(doc.startsWith('---\ninclusion: always\n---\n')).toBe(true);
    expect(product).toContain('# Product: acme-shop');
    expect(product).toContain('An online shop for widgets');
    expect(tech).toContain('- Frameworks and libraries: React, TypeScript compiler, Vite, Vitest, Zod');
    expect(tech).toContain('- `test` (package.json): `vitest run`');
    expect(tech).not.toContain('release');
    expect(structure).toContain('- `src/`: source code (3 files)');
    expect(structure).toContain('- `tests/`: tests (1 file)');
  });

  it('keeps existing files unless asked to overwrite', () => {
    const root = nodeProject();
    write(root, '.nexgile/steering/product.md', 'mine');
    const first = generateSteeringDocs(root);
    expect(first.skipped).toEqual([join(root, '.nexgile', 'steering', 'product.md')]);
    expect(readFileSync(join(root, '.nexgile', 'steering', 'product.md'), 'utf-8')).toBe('mine');
    const second = generateSteeringDocs(root, { overwrite: true });
    expect(second.written).toHaveLength(3);
    expect(readFileSync(join(root, '.nexgile', 'steering', 'product.md'), 'utf-8')).toContain('# Product');
  });

  it('refuses a missing folder and builds the refine prompt', () => {
    expect(() => generateSteeringDocs(join(project(), 'nope'))).toThrow();
    const prompt = buildSteeringGenerationPrompt('/p');
    expect(prompt).toContain(join('/p', '.nexgile', 'steering', 'product.md'));
    expect(prompt).toContain('inclusion: always');
  });

  it('asks the agent to complete the files it wrote, never one of the person that was kept', () => {
    const root = nodeProject();
    write(root, '.nexgile/steering/tech.md', 'mine');
    const result = generateSteeringDocs(root);
    const dir = join(root, '.nexgile', 'steering');
    const [rewrite, rules] = buildSteeringGenerationPrompt(root, result).split('Each file already holds a draft');
    expect(rewrite).toContain('rewrite these two files');
    expect(rewrite).toContain(join(dir, 'product.md'));
    expect(rewrite).toContain(join(dir, 'structure.md'));
    expect(rewrite).not.toContain('tech.md');
    expect(rules).toContain(`Do not change ${join(dir, 'tech.md')}`);
    expect(rules).toContain('list the two files you wrote');

    write(root, '.nexgile/steering/product.md', 'mine');
    write(root, '.nexgile/steering/structure.md', 'mine');
    const kept = generateSteeringDocs(root);
    expect(kept.written).toEqual([]);
    expect(buildSteeringGenerationPrompt(root, kept)).toBe('');
  });
});
