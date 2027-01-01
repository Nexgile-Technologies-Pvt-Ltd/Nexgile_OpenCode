/**
 * Which property-based testing library fits a spec (E5-9, KR-77).
 *
 * A project often holds more than one language: a .NET solution or a Java service with a `package.json` for its browser
 * tests. The library is the one of the language the spec is about: the code files its documents name most, else the
 * language most of the project's own code is written in, else the first manifest found.
 */

import { existsSync, readdirSync, type Dirent } from '../utils/guarded-fs.ts';
import { dirname, join } from 'path';
import { readProjectText } from '../agent/core/project-files.ts';

export interface PbtFramework {
  language: string;
  library: string;
  /** Install command when the library is missing. */
  install: string;
  /** Whether the library is already a dependency of the project. */
  installed: boolean;
}

/** `other`: a language without an entry below, such as Ruby. It is counted, so that a small share of another one does not win. */
type Language = 'csharp' | 'go' | 'java' | 'javascript' | 'other' | 'python' | 'rust';

const LANGUAGE_OF_EXTENSION: Readonly<Record<string, Language>> = {
  ts: 'javascript', tsx: 'javascript', mts: 'javascript', cts: 'javascript', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', vue: 'javascript', svelte: 'javascript',
  py: 'python',
  rs: 'rust',
  go: 'go',
  java: 'java', kt: 'java', kts: 'java',
  cs: 'csharp', razor: 'csharp', cshtml: 'csharp',
  rb: 'other', php: 'other', swift: 'other', scala: 'other', dart: 'other', ex: 'other', exs: 'other', c: 'other', cc: 'other', cpp: 'other', h: 'other', hpp: 'other', fs: 'other', vb: 'other', hs: 'other', clj: 'other',
};

/** The languages in the order in which a manifest decides, when neither the spec nor the code does. */
const MANIFESTS: ReadonlyArray<readonly [Exclude<Language, 'other'>, RegExp]> = [
  ['javascript', /^package\.json$/],
  ['python', /^(?:pyproject\.toml|requirements(?:-dev)?\.txt|setup\.py)$/],
  ['rust', /^Cargo\.toml$/],
  ['go', /^go\.mod$/],
  ['java', /^(?:pom\.xml|build\.gradle(?:\.kts)?)$/],
  ['csharp', /\.(?:csproj|sln|slnx)$|^(?:global\.json|Directory\.(?:Packages|Build)\.props)$/],
];

/** Dependencies, builds and caches: not the project's own code. Folders that begin with a dot are left out too. */
const SKIPPED_FOLDERS: ReadonlySet<string> = new Set(['node_modules', 'bower_components', 'vendor', 'dist', 'build', 'out', 'target', 'bin', 'obj', 'artifacts', 'coverage', '__pycache__', 'venv', 'wwwroot', 'Pods']);
/** How many folder entries are looked at, breadth first, and how many manifests are read. */
const MAX_ENTRIES = 20_000;
const MAX_MANIFESTS = 300;

interface ProjectCode {
  files: Map<Language, number>;
  /** The paths of the manifests of each language, the ones nearest to the root first. */
  manifests: Map<Language, string[]>;
  typescript: number;
  javascript: number;
}

const extensionOf = (name: string): string => /\.([A-Za-z]+)$/.exec(name)?.[1]?.toLowerCase() ?? '';

function readProject(root: string): ProjectCode {
  const found: ProjectCode = { files: new Map(), manifests: new Map(), typescript: 0, javascript: 0 };
  const folders = [root];
  let seen = 0;
  for (let i = 0; i < folders.length && seen < MAX_ENTRIES; i++) {
    let entries: Dirent[];
    try {
      entries = readdirSync(folders[i]!, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) break;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIPPED_FOLDERS.has(entry.name)) folders.push(join(folders[i]!, entry.name));
        continue;
      }
      const of = MANIFESTS.find(([, name]) => name.test(entry.name))?.[0];
      if (of) found.manifests.set(of, [...(found.manifests.get(of) ?? []), join(folders[i]!, entry.name)]);
      const extension = extensionOf(entry.name);
      const language = LANGUAGE_OF_EXTENSION[extension];
      if (!language || of) continue;
      found.files.set(language, (found.files.get(language) ?? 0) + 1);
      if (/^[mc]?tsx?$/.test(extension)) found.typescript++;
      else if (/^[mc]?jsx?$/.test(extension)) found.javascript++;
    }
  }
  return found;
}

/** How often each language's files are named in a spec's documents: a path, or a file's name as code. */
function namedIn(documents: string): Map<Language, number> {
  const named = new Map<Language, number>();
  for (const [, path] of documents.matchAll(/(?:^|[\s`("'[])((?:[\w@.~+-]+\/)*[\w@.~+-]+\.[A-Za-z]{1,6})(?=$|[\s`)"'\],;:.#])/gm)) {
    // "Next.js" and "Node.js" name a product, not a file
    if (!path!.includes('/') && /^[A-Z][\w-]*\.js$/.test(path!)) continue;
    const language = LANGUAGE_OF_EXTENSION[extensionOf(path!)];
    if (language) named.set(language, (named.get(language) ?? 0) + 1);
  }
  return named;
}

/** The language with the highest count, or null without one. */
function most(counts: ReadonlyMap<Language, number>): Language | null {
  let best: Language | null = null;
  for (const [language, count] of counts) if (count > (best === null ? 0 : counts.get(best)!)) best = language;
  return best;
}

function textOf(paths: readonly string[] = []): string {
  return paths.slice(0, MAX_MANIFESTS).map((path) => {
    try {
      return readProjectText(path);
    } catch {
      return '';
    }
  }).join('\n');
}

function javascript(root: string, project: ProjectCode): PbtFramework {
  const manifests = project.manifests.get('javascript') ?? [];
  const text = textOf(manifests);
  const folder = manifests[0] ? dirname(manifests[0]) : root;
  const has = (file: string) => existsSync(join(root, file)) || existsSync(join(folder, file));
  const add = has('bun.lock') || has('bun.lockb') ? 'bun add -d' : has('pnpm-lock.yaml') ? 'pnpm add -D' : has('yarn.lock') ? 'yarn add -D' : 'npm install -D';
  const typed = project.typescript + project.javascript > 0 ? project.typescript >= project.javascript : /typescript/.test(text);
  return { language: typed ? 'TypeScript' : 'JavaScript', library: 'fast-check', install: `${add} fast-check`, installed: /"fast-check"/.test(text) };
}

/** FsCheck has a package for each test framework; the plain one works with every one, and is named where the project has several or none of them. */
function csharp(project: ProjectCode): PbtFramework {
  const text = textOf(project.manifests.get('csharp'));
  const packages = [
    ...(/"xunit\.v3/i.test(text) ? ['FsCheck.Xunit.v3'] : /"xunit(?:\.core)?"/i.test(text) ? ['FsCheck.Xunit'] : []),
    ...(/"NUnit"/i.test(text) ? ['FsCheck.NUnit'] : []),
    ...(/MSTest/i.test(text) ? ['FsCheck'] : []),
  ];
  return { language: 'C#', library: 'FsCheck', install: `dotnet add package ${packages.length === 1 ? packages[0] : 'FsCheck'}`, installed: /"FsCheck/i.test(text) };
}

/** The property-based testing library for a spec with these `documents` (their text) in the project at `projectRoot`. */
export function detectPbtFramework(projectRoot: string, documents = ''): PbtFramework {
  const project = readProject(projectRoot);
  const language = most(namedIn(documents)) ?? most(project.files) ?? MANIFESTS.find(([of]) => project.manifests.has(of))?.[0] ?? 'other';
  const text = () => textOf(project.manifests.get(language));
  switch (language) {
    case 'javascript': return javascript(projectRoot, project);
    case 'python': return { language: 'Python', library: 'Hypothesis', install: 'pip install hypothesis', installed: /hypothesis/i.test(text()) };
    case 'rust': return { language: 'Rust', library: 'proptest', install: 'cargo add --dev proptest', installed: /proptest/.test(text()) };
    case 'go': return { language: 'Go', library: 'rapid (pgregory.net/rapid)', install: 'go get pgregory.net/rapid', installed: /pgregory\.net\/rapid/.test(text()) };
    case 'java': return { language: 'Java/Kotlin', library: 'jqwik', install: 'add net.jqwik:jqwik to the test dependencies', installed: /jqwik/.test(text()) };
    case 'csharp': return csharp(project);
    case 'other': return { language: 'the project language', library: 'the standard property-based testing library for the language', install: '', installed: false };
  }
}
