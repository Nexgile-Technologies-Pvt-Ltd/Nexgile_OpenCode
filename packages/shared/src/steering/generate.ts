/**
 * "Generate steering docs" (E6-2, KR-96).
 *
 * Writes the three foundation steering files Kiro calls product, tech and
 * structure into `<project>/.nexgile/steering/`:
 *
 * - `product.md`   what the project is, who it is for, its main features
 * - `tech.md`      languages, frameworks, tools and the commands to build/test/run
 * - `structure.md` how the folders are organized and where things go
 *
 * Generation has two steps. First the app writes drafts from what it can read
 * directly (manifests, README, the folder tree), so the files exist even
 * without a model. Then it starts an agent turn that explores the project and
 * rewrites the drafts with real knowledge (`buildSteeringGenerationPrompt`).
 * All three files use `inclusion: always`.
 */

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from '../utils/guarded-fs.ts';
import { basename, extname, join } from 'path';
import { parse as parseYaml } from 'yaml';
import { getProjectSteeringDir } from '../nexgile-project/paths.ts';
import { mustNotLeadOut, readProjectText } from '../agent/core/project-files.ts';

export const FOUNDATION_STEERING_DOCS = ['product', 'tech', 'structure'] as const;
export type FoundationSteeringDoc = (typeof FOUNDATION_STEERING_DOCS)[number];

const SKIPPED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', '.next', '.nuxt', 'coverage', '__pycache__', '.venv', 'venv', 'target', '.idea', '.vscode', '.nexgile', '.turbo', '.cache']);

const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.mts': 'TypeScript', '.cts': 'TypeScript',
  '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.cjs': 'JavaScript',
  '.py': 'Python', '.rb': 'Ruby', '.go': 'Go', '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin',
  '.swift': 'Swift', '.cs': 'C#', '.cpp': 'C++', '.cc': 'C++', '.c': 'C', '.h': 'C/C++ headers',
  '.php': 'PHP', '.scala': 'Scala', '.dart': 'Dart', '.ex': 'Elixir', '.exs': 'Elixir',
  '.vue': 'Vue', '.svelte': 'Svelte', '.sql': 'SQL', '.sh': 'Shell', '.ps1': 'PowerShell',
};

/** Dependency name → framework or tool shown in tech.md. */
const KNOWN_PACKAGES: Record<string, string> = {
  react: 'React', next: 'Next.js', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte', '@angular/core': 'Angular',
  electron: 'Electron', express: 'Express', fastify: 'Fastify', koa: 'Koa', '@nestjs/core': 'NestJS', hono: 'Hono',
  '@hapi/hapi': 'hapi', '@trpc/server': 'tRPC', lerna: 'Lerna', nx: 'Nx', turbo: 'Turborepo', storybook: 'Storybook',
  'styled-components': 'styled-components', knex: 'Knex', kysely: 'Kysely', typeorm: 'TypeORM', mongoose: 'Mongoose',
  vite: 'Vite', webpack: 'webpack', esbuild: 'esbuild', tailwindcss: 'Tailwind CSS', typescript: 'TypeScript compiler',
  jest: 'Jest', vitest: 'Vitest', mocha: 'Mocha', '@playwright/test': 'Playwright', cypress: 'Cypress',
  eslint: 'ESLint', prettier: 'Prettier', '@biomejs/biome': 'Biome', prisma: 'Prisma', 'drizzle-orm': 'Drizzle ORM',
  zod: 'Zod', redux: 'Redux', '@reduxjs/toolkit': 'Redux Toolkit', jotai: 'Jotai', zustand: 'Zustand',
  'react-native': 'React Native', expo: 'Expo', graphql: 'GraphQL', 'socket.io': 'Socket.IO',
  django: 'Django', flask: 'Flask', fastapi: 'FastAPI', pytest: 'pytest', numpy: 'NumPy', pandas: 'pandas',
  sqlalchemy: 'SQLAlchemy', pydantic: 'Pydantic', torch: 'PyTorch', tensorflow: 'TensorFlow',
};

export interface ProjectAnalysis {
  name: string;
  description?: string;
  readmeExcerpt?: string;
  /** Languages by file count, most used first. */
  languages: Array<{ language: string; files: number }>;
  frameworks: string[];
  packageManager?: string;
  /** Manifest files found at the root (package.json, pyproject.toml, …). */
  manifests: string[];
  /** Script name → command (package.json scripts, Makefile targets). */
  commands: Array<{ name: string; command: string; source: string }>;
  /** Workspace / monorepo package folders. */
  workspaces: string[];
  /** Top-level folders and files. */
  topLevel: Array<{ name: string; type: 'dir' | 'file'; files?: number }>;
  /** Indented tree, two levels deep. */
  tree: string[];
}

function readJson(path: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(readProjectText(path));
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function readTextFile(path: string, max = 20_000): string | null {
  try {
    return readProjectText(path).slice(0, max);
  } catch {
    return null;
  }
}

function listDir(dir: string): import('fs').Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  } catch {
    return [];
  }
}

/** A line of a table of contents: a list item that is one link. */
const CONTENTS_LINE = /^\s*(?:[-*+]|\d+[.)])\s+\[[^\]]*\]\([^)]*\)\s*$/;

/** First real paragraph of a README (skips headings, badges, HTML and a table of contents). */
export function readmeSummary(markdown: string): string | undefined {
  const paragraphs = markdown.replace(/\r\n/g, '\n').split(/\n\s*\n/);
  for (const raw of paragraphs) {
    const text = raw.trim();
    if (!text || text.startsWith('#') || text.startsWith('<') || text.startsWith('[![') || text.startsWith('![') || text.startsWith('```')) continue;
    if (/^[-*=_]{3,}$/.test(text)) continue;
    if (raw.split('\n').every(line => !line.trim() || CONTENTS_LINE.test(line))) continue;
    return text.replace(/\s+/g, ' ').slice(0, 600);
  }
  return undefined;
}

/**
 * Count source files by language. The walk is bounded by what it visits, not by depth: Java sources lie
 * eight and more folders deep, and a count without them named the wrong main language.
 */
function countLanguages(root: string): Array<{ language: string; files: number }> {
  const counts = new Map<string, number>();
  let visited = 0;
  const stack = [root];
  while (stack.length > 0 && visited < 20_000) {
    const dir = stack.pop()!;
    for (const entry of listDir(dir)) {
      visited++;
      if (entry.isDirectory()) {
        if (!SKIPPED_DIRS.has(entry.name) && !entry.name.startsWith('.')) stack.push(join(dir, entry.name));
      } else if (entry.isFile()) {
        const language = LANGUAGE_BY_EXTENSION[extname(entry.name).toLowerCase()];
        if (language) counts.set(language, (counts.get(language) ?? 0) + 1);
      }
    }
  }
  return [...counts.entries()].map(([language, files]) => ({ language, files })).sort((a, b) => b.files - a.files);
}

function countFiles(dir: string, budget = 5000): number {
  let count = 0;
  const stack = [dir];
  while (stack.length > 0 && count < budget) {
    const current = stack.pop()!;
    for (const entry of listDir(current)) {
      if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name)) stack.push(join(current, entry.name));
      else if (entry.isFile()) count++;
    }
  }
  return count;
}

function buildTree(root: string): string[] {
  const lines: string[] = [];
  const walk = (dir: string, depth: number, prefix: string) => {
    const entries = listDir(dir).filter(e => !(e.isDirectory() && (SKIPPED_DIRS.has(e.name) || e.name.startsWith('.'))) && !e.name.startsWith('.DS_Store'));
    const shown = entries.slice(0, 40);
    for (const entry of shown) {
      lines.push(`${prefix}${entry.name}${entry.isDirectory() ? '/' : ''}`);
      if (entry.isDirectory() && depth < 1) walk(join(dir, entry.name), depth + 1, `${prefix}  `);
    }
    if (entries.length > shown.length) lines.push(`${prefix}… (${entries.length - shown.length} more)`);
  };
  walk(root, 0, '');
  return lines.slice(0, 200);
}

function dependencyNames(pkg: Record<string, unknown>): string[] {
  const names: string[] = [];
  for (const key of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = pkg[key];
    if (deps && typeof deps === 'object') names.push(...Object.keys(deps));
  }
  return names;
}

/** The folders that pnpm-workspace.yaml names. */
function pnpmWorkspaces(root: string): string[] {
  const text = readTextFile(join(root, 'pnpm-workspace.yaml'));
  if (text === null) return [];
  try {
    const packages = (parseYaml(text) as { packages?: unknown } | null)?.packages;
    return Array.isArray(packages) ? packages.filter((p): p is string => typeof p === 'string') : [];
  } catch {
    return [];
  }
}

/** The packages of a monorepo, 200 at most: a folder that is named, or each folder below `packages/*`. */
function workspaceFolders(root: string, patterns: readonly string[]): string[] {
  const folders = new Set<string>();
  for (const pattern of patterns) {
    const named = pattern.replace(/^\.\//, '').replace(/\/+$/, '');
    if (named.startsWith('!') || named.split('/').includes('..')) continue;
    const parent = /^([^*]*)\/\*{1,2}$/.exec(named)?.[1];
    if (parent === undefined) {
      if (!named.includes('*')) folders.add(named);
      continue;
    }
    for (const entry of listDir(join(root, parent))) {
      if (entry.isDirectory() && !SKIPPED_DIRS.has(entry.name)) folders.add(`${parent}/${entry.name}`);
    }
  }
  return [...folders].slice(0, 200);
}

/** Read what can be known about a project without a model. */
export function analyzeProject(projectRoot: string): ProjectAnalysis {
  const manifests: string[] = [];
  const frameworks = new Set<string>();
  const commands: ProjectAnalysis['commands'] = [];
  const workspaces: string[] = [];
  let name = basename(projectRoot);
  let description: string | undefined;
  let packageManager: string | undefined;

  const pkg = readJson(join(projectRoot, 'package.json'));
  if (pkg) {
    manifests.push('package.json');
    if (typeof pkg.name === 'string' && pkg.name) name = pkg.name;
    if (typeof pkg.description === 'string' && pkg.description) description = pkg.description;
    for (const dep of dependencyNames(pkg)) {
      const known = KNOWN_PACKAGES[dep];
      if (known) frameworks.add(known);
    }
    const scripts = pkg.scripts && typeof pkg.scripts === 'object' ? pkg.scripts as Record<string, unknown> : {};
    for (const [script, command] of Object.entries(scripts)) {
      if (typeof command === 'string') commands.push({ name: script, command, source: 'package.json' });
    }
    const ws = Array.isArray(pkg.workspaces) ? pkg.workspaces
      : pkg.workspaces && typeof pkg.workspaces === 'object' && Array.isArray((pkg.workspaces as { packages?: unknown }).packages)
        ? (pkg.workspaces as { packages: unknown[] }).packages : [];
    for (const entry of ws) if (typeof entry === 'string') workspaces.push(entry);
    if (typeof pkg.packageManager === 'string') packageManager = pkg.packageManager.split('@')[0];
  }
  for (const entry of pnpmWorkspaces(projectRoot)) if (!workspaces.includes(entry)) workspaces.push(entry);
  // what a monorepo is built with stands in its packages, not at its root
  for (const folder of workspaceFolders(projectRoot, workspaces)) {
    for (const dep of dependencyNames(readJson(join(projectRoot, folder, 'package.json')) ?? {})) {
      const known = KNOWN_PACKAGES[dep];
      if (known) frameworks.add(known);
    }
  }
  if (!packageManager) {
    if (existsSync(join(projectRoot, 'bun.lock')) || existsSync(join(projectRoot, 'bun.lockb'))) packageManager = 'bun';
    else if (existsSync(join(projectRoot, 'pnpm-lock.yaml'))) packageManager = 'pnpm';
    else if (existsSync(join(projectRoot, 'yarn.lock'))) packageManager = 'yarn';
    else if (existsSync(join(projectRoot, 'package-lock.json'))) packageManager = 'npm';
  }

  const pyproject = readTextFile(join(projectRoot, 'pyproject.toml'));
  if (pyproject !== null) {
    manifests.push('pyproject.toml');
    const nameMatch = /^\s*name\s*=\s*"([^"]+)"/m.exec(pyproject);
    if (nameMatch && !pkg) name = nameMatch[1]!;
    const descMatch = /^\s*description\s*=\s*"([^"]+)"/m.exec(pyproject);
    if (descMatch && !description) description = descMatch[1];
    for (const [dep, label] of Object.entries(KNOWN_PACKAGES)) {
      if (new RegExp(`["'\\s]${dep.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}[\\s"'=<>~!\\[]`, 'i').test(pyproject)) frameworks.add(label);
    }
    if (/\[tool\.poetry\]/.test(pyproject)) packageManager ??= 'poetry';
    if (existsSync(join(projectRoot, 'uv.lock'))) packageManager ??= 'uv';
  }
  const requirements = readTextFile(join(projectRoot, 'requirements.txt'));
  if (requirements !== null) {
    manifests.push('requirements.txt');
    for (const line of requirements.split('\n')) {
      const dep = line.trim().split(/[=<>~!\[; ]/)[0]?.toLowerCase();
      if (dep && KNOWN_PACKAGES[dep]) frameworks.add(KNOWN_PACKAGES[dep]!);
    }
    packageManager ??= 'pip';
  }
  for (const [file, label] of [['Cargo.toml', 'cargo'], ['go.mod', 'go modules'], ['pom.xml', 'Maven'], ['build.gradle', 'Gradle'], ['build.gradle.kts', 'Gradle'], ['Gemfile', 'Bundler'], ['composer.json', 'Composer'], ['pubspec.yaml', 'pub']] as const) {
    if (existsSync(join(projectRoot, file))) {
      manifests.push(file);
      packageManager ??= label;
    }
  }
  for (const file of ['Dockerfile', 'docker-compose.yml', 'compose.yaml', 'Makefile', 'tsconfig.json', '.github']) {
    if (existsSync(join(projectRoot, file))) manifests.push(file);
  }
  if (existsSync(join(projectRoot, 'Dockerfile'))) frameworks.add('Docker');

  const makefile = readTextFile(join(projectRoot, 'Makefile'));
  if (makefile) {
    for (const match of makefile.matchAll(/^([A-Za-z0-9_.-]+):(?!=)/gm)) {
      if (!match[1]!.startsWith('.')) commands.push({ name: match[1]!, command: `make ${match[1]}`, source: 'Makefile' });
    }
  }

  const readmeName = listDir(projectRoot).find(e => e.isFile() && /^readme(\.md|\.markdown|\.txt|\.rst)?$/i.test(e.name))?.name;
  const readme = readmeName ? readTextFile(join(projectRoot, readmeName)) : null;
  const readmeExcerpt = readme ? readmeSummary(readme) : undefined;

  const topLevel: ProjectAnalysis['topLevel'] = listDir(projectRoot)
    .filter(e => !e.name.startsWith('.') && !(e.isDirectory() && SKIPPED_DIRS.has(e.name)))
    .slice(0, 60)
    .map(e => e.isDirectory()
      ? { name: e.name, type: 'dir' as const, files: countFiles(join(projectRoot, e.name)) }
      : { name: e.name, type: 'file' as const });

  return {
    name,
    ...(description ? { description } : {}),
    ...(readmeExcerpt ? { readmeExcerpt } : {}),
    languages: countLanguages(projectRoot),
    frameworks: [...frameworks].sort(),
    ...(packageManager ? { packageManager } : {}),
    manifests,
    commands: commands.slice(0, 40),
    workspaces,
    topLevel,
    tree: buildTree(projectRoot),
  };
}

/** Common folder names → what they usually hold (a starting point for structure.md). */
const FOLDER_HINTS: Record<string, string> = {
  src: 'source code', lib: 'library code', app: 'application code', apps: 'applications (monorepo)',
  packages: 'packages (monorepo)', components: 'UI components', pages: 'pages / routes', routes: 'routes',
  api: 'API code', server: 'server code', client: 'client code', test: 'tests', tests: 'tests', __tests__: 'tests',
  spec: 'tests', e2e: 'end-to-end tests', docs: 'documentation', scripts: 'build and maintenance scripts',
  public: 'static assets served as-is', assets: 'static assets', static: 'static assets', config: 'configuration',
  migrations: 'database migrations', bin: 'executables', cmd: 'command entry points', internal: 'internal packages',
  examples: 'examples', tools: 'developer tools', infra: 'infrastructure', deploy: 'deployment', workers: 'background workers',
};

const filesOf = (count: number) => (count === 1 ? '1 file' : `${count} files`);

const FRONT_MATTER = '---\ninclusion: always\n---\n';

const DRAFT_NOTE = '<!-- Draft written by Nexgile Code from the project files. Edit freely: this file is included in every chat in this project. -->';

export function renderProductDoc(a: ProjectAnalysis): string {
  const lines = [FRONT_MATTER, `# Product: ${a.name}`, '', DRAFT_NOTE, '', '## Purpose', ''];
  lines.push(a.description ?? a.readmeExcerpt ?? `_Describe what ${a.name} does and the problem it solves._`);
  if (a.description && a.readmeExcerpt && a.readmeExcerpt !== a.description) lines.push('', a.readmeExcerpt);
  lines.push('', '## Users', '', '_Who uses this product, and what they need from it._');
  lines.push('', '## Key features', '', '_The main capabilities, one per line._');
  lines.push('', '## Goals and non-goals', '', '_What the product optimizes for, and what is deliberately out of scope._');
  return `${lines.join('\n')}\n`;
}

export function renderTechDoc(a: ProjectAnalysis): string {
  const lines = [FRONT_MATTER, '# Technology', '', DRAFT_NOTE, '', '## Stack', ''];
  if (a.languages.length) lines.push(`- Languages: ${a.languages.slice(0, 6).map(l => `${l.language} (${filesOf(l.files)})`).join(', ')}`);
  if (a.frameworks.length) lines.push(`- Frameworks and libraries: ${a.frameworks.join(', ')}`);
  if (a.packageManager) lines.push(`- Package manager / build tool: ${a.packageManager}`);
  if (a.manifests.length) lines.push(`- Project files: ${a.manifests.join(', ')}`);
  if (lines[lines.length - 1] === '') lines.push('_List the languages, frameworks and services this project uses._');
  lines.push('', '## Commands', '');
  const important = a.commands.filter(c => /^(dev|start|build|test|lint|typecheck|check|format|fmt|run|serve)(:|$)/.test(c.name));
  const shown = (important.length ? important : a.commands).slice(0, 15);
  if (shown.length) {
    for (const c of shown) lines.push(`- \`${c.name}\` (${c.source}): \`${c.command}\``);
  } else {
    lines.push('_How to install, build, test and run the project._');
  }
  lines.push('', '## Conventions', '', '_Coding style, testing expectations and libraries to prefer or avoid._');
  return `${lines.join('\n')}\n`;
}

export function renderStructureDoc(a: ProjectAnalysis): string {
  const lines = [FRONT_MATTER, '# Project structure', '', DRAFT_NOTE, '', '## Top-level layout', ''];
  for (const entry of a.topLevel.filter(e => e.type === 'dir')) {
    const hint = FOLDER_HINTS[entry.name.toLowerCase()];
    lines.push(`- \`${entry.name}/\`${hint ? `: ${hint}` : ''}${entry.files ? ` (${filesOf(entry.files)})` : ''}`);
  }
  if (a.workspaces.length) lines.push('', `Workspace packages: ${a.workspaces.map(w => `\`${w}\``).join(', ')}`);
  lines.push('', '## Tree', '', '```', ...a.tree, '```');
  lines.push('', '## Where things go', '', '_Naming conventions, where new modules, tests and assets belong, and import rules._');
  return `${lines.join('\n')}\n`;
}

export interface GenerateSteeringOptions {
  /** Replace files that already exist (default false: existing files are kept). */
  overwrite?: boolean;
}

export interface GenerateSteeringResult {
  steeringDir: string;
  written: string[];
  skipped: string[];
  analysis: ProjectAnalysis;
}

/** Write draft `product.md`, `tech.md` and `structure.md` for the project. */
export function generateSteeringDocs(projectRoot: string, options: GenerateSteeringOptions = {}): GenerateSteeringResult {
  if (!existsSync(projectRoot) || !statSync(projectRoot).isDirectory()) {
    throw new Error(`Project folder not found: ${projectRoot}`);
  }
  const analysis = analyzeProject(projectRoot);
  const steeringDir = getProjectSteeringDir(projectRoot);
  mkdirSync(steeringDir, { recursive: true });
  const renderers: Record<FoundationSteeringDoc, (a: ProjectAnalysis) => string> = {
    product: renderProductDoc,
    tech: renderTechDoc,
    structure: renderStructureDoc,
  };
  const written: string[] = [];
  const skipped: string[] = [];
  for (const doc of FOUNDATION_STEERING_DOCS) {
    const path = join(steeringDir, `${doc}.md`);
    if (existsSync(path) && !options.overwrite) {
      skipped.push(path);
      continue;
    }
    mustNotLeadOut(path);
    writeFileSync(path, renderers[doc](analysis), 'utf-8');
    written.push(path);
  }
  return { steeringDir, written, skipped, analysis };
}

const DOC_CONTENTS: Record<FoundationSteeringDoc, string> = {
  product: 'purpose, target users, key features, goals and non-goals.',
  tech: 'languages, frameworks, libraries, tools, and the exact commands to install, build, test, lint and run.',
  structure: 'folder layout, what lives where, naming and import conventions, and where new code and tests should go.',
};

/**
 * The prompt for the agent turn that turns the drafts into real steering docs.
 * The agent explores the project and rewrites each draft in place. A file that
 * was there before and was kept (`skipped`) is the person's: the agent reads it
 * and leaves it as it is. Empty when every file was kept.
 */
export function buildSteeringGenerationPrompt(
  projectRoot: string,
  { skipped = [] }: Partial<Pick<GenerateSteeringResult, 'skipped'>> = {},
): string {
  const dir = getProjectSteeringDir(projectRoot);
  const drafts = FOUNDATION_STEERING_DOCS
    .map(doc => ({ path: join(dir, `${doc}.md`), contents: DOC_CONTENTS[doc] }))
    .filter(({ path }) => !skipped.includes(path));
  // Every file was kept: there is nothing for the agent to complete
  if (drafts.length === 0) return '';
  const one = drafts.length === 1;
  const files = one ? 'file' : `${drafts.length === 2 ? 'two' : 'three'} files`;
  return [
    'Generate the steering docs for this project.',
    '',
    `Explore the project at ${projectRoot} (README, manifests, entry points, a sample of source and test files) and then rewrite ${one ? `this ${files} so it describes` : `these ${files} so they describe`} the project accurately and concisely:`,
    '',
    ...drafts.map(({ path, contents }) => `- ${path}: ${contents}`),
    '',
    'Each file already holds a draft written from the project files. Keep the front matter exactly as it is (`inclusion: always`), replace every placeholder in italics with real content, drop the draft comment, and keep each file under about 150 lines. State only what you verified in the project; do not invent features or commands.',
    ...(skipped.length > 0
      ? [`Do not change ${skipped.join(' or ')}: it was there before and the user chose to keep it. Do not repeat what it says; if something in it does not match the project, say so in your answer.`]
      : []),
    `When you are done, list the ${files} you wrote.`,
  ].join('\n');
}
