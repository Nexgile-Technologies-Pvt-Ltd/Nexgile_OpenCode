/**
 * Which files the codebase index takes, by path alone (no file system): the folders it never enters, the text formats
 * it reads and the generated files it leaves out. `walker.ts` applies these with the ignore files and each file's size;
 * platform-api's code coverage (BRN-2) applies them to a repository's tree, where Git already left ignored files out.
 * Browser-safe and free of Node imports (`@nexgile/shared/codebase-index/file-rules`).
 */
import { fileExtension } from './symbols.ts'

/** Folders never indexed, ignored or not (dependencies, VCS data, caches, build output of common tools). */
export const ALWAYS_SKIPPED_DIRS = new Set([
  '.git', '.hg', '.svn', '.jj', 'node_modules', 'bower_components', '__pycache__', '.venv', 'venv',
  '.tox', '.mypy_cache', '.pytest_cache', '.ruff_cache', '.next', '.nuxt', '.svelte-kit', '.turbo',
  '.cache', '.parcel-cache', '.gradle', '.idea', '.terraform', 'Pods', 'DerivedData', '.dart_tool',
  '.nexgile', '.claude',
])

/** Text formats worth indexing. Anything else (images, archives, binaries) is skipped. */
const INDEXED_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'astro',
  'py', 'pyi', 'go', 'rs', 'java', 'kt', 'kts', 'cs', 'swift', 'scala', 'dart', 'groovy',
  'rb', 'rake', 'php', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'm', 'mm',
  'lua', 'pl', 'pm', 'r', 'jl', 'ex', 'exs', 'erl', 'hrl', 'clj', 'cljs', 'elm', 'hs', 'ml', 'mli',
  'fs', 'fsx', 'zig', 'nim', 'v', 'sol',
  'sh', 'bash', 'zsh', 'fish', 'ps1', 'psm1', 'bat', 'cmd',
  'sql', 'graphql', 'gql', 'proto', 'prisma',
  'html', 'htm', 'css', 'scss', 'sass', 'less', 'xml', 'xsd', 'svg',
  'json', 'jsonc', 'json5', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'properties', 'env',
  'md', 'mdx', 'markdown', 'rst', 'txt', 'adoc', 'tex',
  'gradle', 'cmake', 'mk', 'tf', 'hcl', 'nix', 'dockerfile',
])

/** Extensionless files worth indexing. */
const INDEXED_FILENAMES = new Set([
  'dockerfile', 'makefile', 'rakefile', 'gemfile', 'procfile', 'justfile', 'cmakelists.txt',
  'readme', 'license', 'jenkinsfile', 'vagrantfile', 'brewfile',
])

/** Generated files that would drown real code in search results. */
const SKIPPED_FILENAMES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'cargo.lock',
  'poetry.lock', 'composer.lock', 'gemfile.lock', 'go.sum', 'uv.lock', 'pipfile.lock',
])

/** Whether a file name looks like an indexable text file (before reading it). */
export function isIndexableFileName(relPath: string): boolean {
  const base = relPath.slice(relPath.lastIndexOf('/') + 1).toLowerCase()
  if (SKIPPED_FILENAMES.has(base)) return false
  if (/\.min\.(js|css)$/.test(base) || /\.(map|snap)$/.test(base)) return false
  if (INDEXED_FILENAMES.has(base)) return true
  const ext = fileExtension(base)
  return INDEXED_EXTENSIONS.has(ext)
}

export function isAlwaysSkippedDir(name: string): boolean {
  return ALWAYS_SKIPPED_DIRS.has(name)
}

/** Files larger than this are not indexed. */
export const INDEXED_FILE_MAX_BYTES = 512 * 1024

/**
 * Whether the index takes the file at `relPath` (forward slashes, relative to the repository root): no folder of its
 * path is always skipped and its name is an indexable text file's. Its size is checked apart (`INDEXED_FILE_MAX_BYTES`).
 */
export function isIndexedPath(relPath: string): boolean {
  const parts = relPath.split('/')
  for (let i = 0; i < parts.length - 1; i++) if (ALWAYS_SKIPPED_DIRS.has(parts[i]!)) return false
  return isIndexableFileName(relPath)
}
