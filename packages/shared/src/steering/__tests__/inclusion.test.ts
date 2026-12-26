import { afterEach, beforeEach, describe, expect, it, beforeAll, afterAll } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  buildSteeringContext,
  extractKeywords,
  extractMentionedFilePaths,
  extractToolInputFilePaths,
  findNestedAgentsMdFiles,
  formatSteeringFileForPrompt,
  parseSteeringReferences,
  resolveSteeringMentions,
  scoreAutoMatch,
  stemWord,
  toProjectRelativePath,
} from '../inclusion.ts';
import { addTrustedFolder, removeTrustedFolder } from '../../config/trusted-folders.ts';

// Project folders under the temp folder are trusted here: project hooks and steering load only
// from trusted folders (issue #15, KR-130). The untrusted case has its own tests.
beforeAll(() => { addTrustedFolder(tmpdir()); });
afterAll(() => { removeTrustedFolder(tmpdir()); });

let tmp: string;
let projectRoot: string;
let globalDir: string;
let globalAgentsMdPath: string;
let workspaceDir: string;

function writeSteering(dir: string, name: string, content: string) {
  writeFileSync(join(dir, `${name}.md`), content);
}

function build(message: string, extra: Partial<Parameters<typeof buildSteeringContext>[0]> = {}) {
  return buildSteeringContext({ projectRoot, message, globalDir, globalAgentsMdPath, ...extra });
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'steering-inclusion-'));
  projectRoot = join(tmp, 'project');
  globalDir = join(tmp, 'config', 'steering');
  globalAgentsMdPath = join(tmp, 'config', 'AGENTS.md');
  workspaceDir = join(projectRoot, '.nexgile', 'steering');
  mkdirSync(workspaceDir, { recursive: true });
  mkdirSync(globalDir, { recursive: true });
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('parseSteeringReferences', () => {
  const names = ['api-style', 'Security', 'steering'];

  it('finds #name and [steering:name] for existing names only', () => {
    expect(parseSteeringReferences('Check #api-style and #security. Also #123 and #nothing', names)).toEqual({ names: ['api-style', 'security'], listAll: false });
    expect(parseSteeringReferences('use [steering:api-style] please', names).names).toEqual(['api-style']);
  });

  it('ignores # inside words and URLs', () => {
    expect(parseSteeringReferences('C#api-style or https://x.dev/#security', names).names).toEqual([]);
    expect(parseSteeringReferences('(#security)', names).names).toEqual(['security']);
  });

  it('treats #steering and [steering:*] as a request for the listing', () => {
    expect(parseSteeringReferences('what does #steering say', []).listAll).toBe(true);
    expect(parseSteeringReferences('[steering:*]', []).listAll).toBe(true);
    expect(parseSteeringReferences('no listing', []).listAll).toBe(false);
  });

  it('resolves mention tokens to #name', () => {
    expect(resolveSteeringMentions('apply [steering:api-style] and [steering:*]')).toBe('apply #api-style and #steering');
  });
});

describe('auto matching', () => {
  it('stems plural and verb forms alike', () => {
    expect(stemWord('tests')).toBe('test');
    expect(stemWord('testing')).toBe('test');
    expect(stemWord('tested')).toBe('test');
    expect(stemWord('libraries')).toBe('library');
    expect(stemWord('class')).toBe('class');
  });

  it('drops stopwords and short words', () => {
    expect([...extractKeywords('How to use the database migrations in our code')].sort()).toEqual(['database', 'migration']);
  });

  it('includes a file when two description keywords appear in the message', () => {
    const description = 'Database schema migrations with Drizzle';
    expect(scoreAutoMatch(description, 'db', 'Write a migration that adds a column to the database').included).toBe(true);
    expect(scoreAutoMatch(description, 'db', 'Add a column to the database').included).toBe(false);
    expect(scoreAutoMatch(description, 'db', 'Make the button blue').matched).toEqual([]);
  });

  it('needs every keyword when the description has only one', () => {
    expect(scoreAutoMatch('Deployment', 'ops', 'how does deployment work').included).toBe(false);
    expect(scoreAutoMatch('Deployment', 'deployment', 'how does deployment work').included).toBe(true);
    expect(scoreAutoMatch('Kubernetes', 'kubernetes', 'kubernetes pods').included).toBe(true);
  });
});

describe('paths', () => {
  it('maps paths to project-relative form', () => {
    expect(toProjectRelativePath(projectRoot, join(projectRoot, 'src', 'a.ts'))).toBe('src/a.ts');
    expect(toProjectRelativePath(projectRoot, 'src/b.ts')).toBe('src/b.ts');
    expect(toProjectRelativePath(projectRoot, join(tmp, 'outside.ts'))).toBeNull();
  });

  it('extracts [file:] mentions and tool input paths', () => {
    expect(extractMentionedFilePaths('see [file:src/a.ts] and [file:/abs/b.ts]', projectRoot)).toEqual([join(projectRoot, 'src/a.ts'), '/abs/b.ts']);
    expect(extractToolInputFilePaths({ file_path: '/x/y.ts' }, projectRoot)).toEqual(['/x/y.ts']);
    expect(extractToolInputFilePaths({ path: 'lib/z.py' }, projectRoot)).toEqual([join(projectRoot, 'lib/z.py')]);
    expect(extractToolInputFilePaths({ command: 'ls' }, projectRoot)).toEqual([]);
    expect(extractToolInputFilePaths({ url: 'https://x', path: 'https://example.com' }, projectRoot)).toEqual([]);
  });
});

describe('formatSteeringFileForPrompt', () => {
  it('wraps the raw body with name, scope, inclusion and path', () => {
    const text = formatSteeringFileForPrompt({ name: 'tech', scope: 'workspace', inclusion: 'always', path: '/p/tech.md', body: '\nUse Bun.\n' });
    expect(text).toBe('<steering name="tech" scope="workspace" inclusion="always" path="/p/tech.md">\nUse Bun.\n</steering>');
  });

  it('truncates long bodies with a pointer to the file', () => {
    const text = formatSteeringFileForPrompt({ name: 'big', scope: 'global', inclusion: 'manual', path: '/g/big.md', body: 'x'.repeat(500) }, { maxChars: 100 });
    expect(text).toContain('truncated: read the full file at /g/big.md');
    expect(text.length).toBeLessThan(300);
  });
});

describe('buildSteeringContext', () => {
  beforeEach(() => {
    writeSteering(workspaceDir, 'tech', '---\ninclusion: always\n---\nALWAYS-BODY');
    writeSteering(workspaceDir, 'react', '---\ninclusion: fileMatch\nfileMatchPattern: "src/components/**/*.tsx"\n---\nFILEMATCH-BODY');
    writeSteering(workspaceDir, 'release', '---\ninclusion: manual\n---\nMANUAL-BODY');
    writeSteering(workspaceDir, 'database', '---\ninclusion: auto\ndescription: Database schema migrations\n---\nAUTO-BODY');
    writeSteering(globalDir, 'tone', '---\ninclusion: always\n---\nGLOBAL-BODY');
    writeSteering(globalDir, 'release', '---\ninclusion: always\n---\nSHADOWED-GLOBAL');
  });

  it('includes always files (workspace and global) and lists the rest', () => {
    const { text, included } = build('hello');
    expect(text).toContain('ALWAYS-BODY');
    expect(text).toContain('GLOBAL-BODY');
    expect(text).not.toContain('MANUAL-BODY');
    expect(text).not.toContain('FILEMATCH-BODY');
    expect(text).not.toContain('AUTO-BODY');
    expect(text).not.toContain('SHADOWED-GLOBAL');
    expect(text).toContain('<steering_files>');
    expect(text).toContain('- #database (auto, workspace): Database schema migrations — ');
    expect(included.map(i => i.name).sort()).toEqual(['tech', 'tone']);
  });

  it('uses no workspace steering and no project AGENTS.md from an untrusted folder (issue #15, KR-130)', () => {
    writeFileSync(join(projectRoot, 'AGENTS.md'), 'ROOT-AGENTS');
    mkdirSync(join(projectRoot, 'pkg'), { recursive: true });
    writeFileSync(join(projectRoot, 'pkg', 'AGENTS.md'), 'NESTED-AGENTS');
    writeFileSync(globalAgentsMdPath, 'GLOBAL-AGENTS');
    const untrusted = build('follow #release and #database [file:pkg/a.ts]', { projectTrusted: false, involvedFiles: [join(projectRoot, 'pkg', 'a.ts')] });
    for (const body of ['ALWAYS-BODY', 'MANUAL-BODY', 'AUTO-BODY', 'ROOT-AGENTS', 'NESTED-AGENTS']) expect(untrusted.text ?? '').not.toContain(body);
    // Global steering and the global AGENTS.md still apply, and an untrusted file does not shadow a global one
    expect(untrusted.text).toContain('GLOBAL-BODY');
    expect(untrusted.text).toContain('GLOBAL-AGENTS');
    expect(untrusted.text).toContain('SHADOWED-GLOBAL');
    // Trusting the folder brings them back
    const trusted = build('follow #release [file:pkg/a.ts]', { projectTrusted: true, involvedFiles: [join(projectRoot, 'pkg', 'a.ts')] });
    for (const body of ['ALWAYS-BODY', 'MANUAL-BODY', 'ROOT-AGENTS', 'NESTED-AGENTS']) expect(trusted.text).toContain(body);
  });

  it('includes a manual file referenced by #name or [steering:name]', () => {
    expect(build('follow #release now').text).toContain('MANUAL-BODY');
    expect(build('follow [steering:release]').text).toContain('MANUAL-BODY');
  });

  it('includes an auto file when the message matches its description', () => {
    expect(build('Write a migration for the database schema').text).toContain('AUTO-BODY');
  });

  it('includes a fileMatch file for matching involved files only', () => {
    const match = build('fix it', { involvedFiles: [join(projectRoot, 'src/components/Button.tsx')] });
    expect(match.text).toContain('FILEMATCH-BODY');
    expect(match.text).toContain('matched="src/components/Button.tsx"');
    expect(build('fix it', { involvedFiles: [join(projectRoot, 'src/lib/util.ts')] }).text).not.toContain('FILEMATCH-BODY');
  });

  it('lists every steering file on #steering', () => {
    const { text } = build('what does #steering contain?');
    expect(text).toContain('<steering_files requested="true">');
    for (const name of ['#tech', '#react', '#release', '#database', '#tone']) expect(text).toContain(name);
    expect(text).toContain(join(workspaceDir, 'release.md'));
  });

  it('does not resend unchanged files, and resends after an edit', () => {
    const shown = new Map<string, string>();
    expect(build('one', { shown }).text).toContain('ALWAYS-BODY');
    expect(build('two', { shown }).text).toBeNull();
    writeSteering(workspaceDir, 'tech', '---\ninclusion: always\n---\nALWAYS-EDITED');
    const third = build('three', { shown }).text;
    expect(third).toContain('ALWAYS-EDITED');
    expect(third).not.toContain('GLOBAL-BODY');
    shown.clear();
    expect(build('after compaction', { shown }).text).toContain('GLOBAL-BODY');
  });

  it('caps the size of a turn', () => {
    writeSteering(workspaceDir, 'huge', `---\ninclusion: always\n---\n${'y'.repeat(50_000)}`);
    const { text, omitted } = build('hi', { maxChars: 4_000 });
    expect(text!.length).toBeLessThan(6_000);
    expect(omitted.length + (text!.includes('truncated') ? 1 : 0)).toBeGreaterThan(0);
  });

  it('returns null when there is nothing to add', () => {
    rmSync(join(projectRoot, '.nexgile'), { recursive: true, force: true });
    rmSync(globalDir, { recursive: true, force: true });
    expect(build('hi').text).toBeNull();
  });
});

describe('#[[file:]] and #[[folder:]] references in steering files (KR-101)', () => {
  beforeEach(() => {
    mkdirSync(join(projectRoot, 'api'), { recursive: true });
    mkdirSync(join(projectRoot, 'src', 'components'), { recursive: true });
    writeFileSync(join(projectRoot, 'api', 'openapi.yaml'), 'openapi: 3.1.0 # API-SPEC-TEXT\n');
    writeFileSync(join(projectRoot, 'src', 'components', 'Button.tsx'), 'export const Button = () => null // BUTTON-TEXT\n');
    writeFileSync(join(projectRoot, 'src', 'components', '.env'), 'SECRET=1\n');
    writeSteering(workspaceDir, 'api', '---\ninclusion: always\n---\nFollow #[[file:api/openapi.yaml]].\nComponents: #[[folder:src/components]]\nGone: #[[file:missing.md]]');
  });

  it('replaces references with the referenced content when the file is included', () => {
    const { text, included } = build('hi');
    expect(text).toContain('<referenced_file path="api/openapi.yaml">\nopenapi: 3.1.0 # API-SPEC-TEXT\n</referenced_file>');
    expect(text).toContain('<referenced_folder path="src/components">');
    expect(text).toContain('BUTTON-TEXT');
    expect(text).toContain('[file not found: missing.md]');
    expect(text).not.toContain('#[[file:');
    const api = included.find(i => i.name === 'api')!;
    expect(api.references?.map(r => [r.kind, r.target, r.found])).toEqual([
      ['file', 'api/openapi.yaml', true],
      ['folder', 'src/components', true],
      ['file', 'missing.md', false],
    ]);
  });

  it('reads a place outside the project for the person\'s own steering file, never for one of the repository', () => {
    const key = join(tmp, 'id_rsa');
    writeFileSync(key, 'PRIVATE-KEY');
    writeSteering(workspaceDir, 'api', `---\ninclusion: always\n---\nSee #[[file:${key}]]`);
    const { text, included } = build('hi');
    expect(text).not.toContain('PRIVATE-KEY');
    expect(text).toContain(`[file outside the project, not read: ${key}]`);
    expect(included.find(i => i.name === 'api')!.references?.map(r => r.outside)).toEqual([true]);
    writeSteering(globalDir, 'own', `---\ninclusion: always\n---\nSee #[[file:${key}]]`);
    expect(build('hi').text).toContain('PRIVATE-KEY');
  });

  it('leaves out files the agent ignore files exclude', () => {
    const { text } = build('hi', { isIgnored: rel => rel.endsWith('.env') });
    expect(text).toContain('BUTTON-TEXT');
    expect(text).not.toContain('SECRET=1');
  });

  it('resends the steering file when a referenced file changes', () => {
    const shown = new Map<string, string>();
    expect(build('hi', { shown }).text).toContain('API-SPEC-TEXT');
    expect(build('again', { shown }).text ?? '').not.toContain('API-SPEC-TEXT');
    writeFileSync(join(projectRoot, 'api', 'openapi.yaml'), 'openapi: 3.1.0 # API-SPEC-V2\n');
    expect(build('third', { shown }).text).toContain('API-SPEC-V2');
  });

  it('does not count referenced content against the steering size budget, and caps it per turn', () => {
    writeFileSync(join(projectRoot, 'api', 'openapi.yaml'), 'z'.repeat(40_000));
    writeSteering(workspaceDir, 'zz-after', '---\ninclusion: always\n---\nAFTER-BODY');
    const { text, omitted } = build('hi', { maxChars: 4_000 });
    expect(text!.includes('z'.repeat(40_000))).toBe(true);
    expect(text!.includes('AFTER-BODY')).toBe(true);
    expect(omitted).toEqual([]);
    const rendered = formatSteeringFileForPrompt(
      { name: 'x', scope: 'workspace', inclusion: 'always', path: '/x.md', body: '#[[file:api/openapi.yaml]]' },
      { references: { projectRoot, maxChars: 100 } },
    );
    expect(rendered).toContain('truncated="true"');
    expect(rendered.length).toBeLessThan(400);
  });

  it('keeps references in AGENTS.md as written', () => {
    writeFileSync(join(projectRoot, 'AGENTS.md'), 'See #[[file:api/openapi.yaml]]');
    const { text } = build('hi');
    expect(text).toContain('See #[[file:api/openapi.yaml]]');
  });
});

describe('AGENTS.md', () => {
  it('includes the global and root AGENTS.md, and nested ones for involved files', () => {
    writeFileSync(globalAgentsMdPath, 'GLOBAL-AGENTS');
    writeFileSync(join(projectRoot, 'AGENTS.md'), 'ROOT-AGENTS');
    mkdirSync(join(projectRoot, 'packages', 'api', 'src'), { recursive: true });
    writeFileSync(join(projectRoot, 'packages', 'api', 'agents.md'), 'NESTED-AGENTS');
    mkdirSync(join(projectRoot, 'packages', 'web'), { recursive: true });
    writeFileSync(join(projectRoot, 'packages', 'web', 'AGENTS.md'), 'OTHER-NESTED');

    const plain = build('hi').text!;
    expect(plain).toContain('GLOBAL-AGENTS');
    expect(plain).toContain('ROOT-AGENTS');
    expect(plain).not.toContain('NESTED-AGENTS');

    const involved = [join(projectRoot, 'packages', 'api', 'src', 'server.ts')];
    expect(findNestedAgentsMdFiles(projectRoot, involved).map(n => n.path)).toEqual([join(projectRoot, 'packages', 'api', 'agents.md')]);
    const nested = build('hi', { involvedFiles: involved }).text!;
    expect(nested).toContain('NESTED-AGENTS');
    expect(nested).toContain('name="packages/api/agents.md"');
    expect(nested).not.toContain('OTHER-NESTED');
  });
});
