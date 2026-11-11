/**
 * Lists the files of a workspace folder that belong in the codebase index.
 *
 * Respects `.gitignore` files at every level (with negation, as git does), `.git/info/exclude`
 * and a `.nexgileignore` file, always skips VCS and dependency folders, never follows symbolic
 * links, and keeps only text files of a sensible size. The same rules answer "is this path
 * indexed?" for the file watcher.
 */

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import ignore from 'ignore'
import { fileExtension } from './symbols.ts'

type Ignore = ReturnType<typeof ignore>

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

export interface WalkLimits {
  /** Stop after this many files (the index reports itself as truncated). */
  maxFiles: number
  /** Skip files larger than this. */
  maxFileBytes: number
  /** Stop descending after this many folders. */
  maxDirs: number
}

export const DEFAULT_WALK_LIMITS: WalkLimits = {
  maxFiles: 20_000,
  maxFileBytes: 512 * 1024,
  maxDirs: 20_000,
}

export interface WalkedFile {
  /** Path relative to the root, with forward slashes. */
  rel: string
  size: number
  mtimeMs: number
}

export interface WalkResult {
  files: WalkedFile[]
  /** Relative folder paths that were walked ('' is the root). */
  dirs: string[]
  truncated: boolean
}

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

interface IgnoreLayer {
  /** Relative folder the rules apply to ('' for root). */
  base: string
  ig: Ignore
}

/**
 * The ignore rules of a folder tree, loaded lazily per folder and cached. Rules of deeper
 * `.gitignore` files override shallower ones, like git.
 */
export class IgnoreRules {
  private readonly layers = new Map<string, IgnoreLayer | null>()

  constructor(private readonly root: string) {}

  /** Forget cached rules (after a `.gitignore` changed). */
  clear(): void {
    this.layers.clear()
  }

  private async layerFor(dirRel: string): Promise<IgnoreLayer | null> {
    if (this.layers.has(dirRel)) return this.layers.get(dirRel) ?? null
    const contents: string[] = []
    const abs = dirRel ? join(this.root, dirRel) : this.root
    for (const name of ['.gitignore', '.nexgileignore']) {
      try {
        contents.push(await readFile(join(abs, name), 'utf8'))
      } catch {
        // no such file
      }
    }
    if (!dirRel) {
      try {
        contents.push(await readFile(join(this.root, '.git', 'info', 'exclude'), 'utf8'))
      } catch {
        // not a git checkout, or no excludes
      }
    }
    const layer = contents.length > 0 ? { base: dirRel, ig: ignore().add(contents.join('\n')) } : null
    this.layers.set(dirRel, layer)
    return layer
  }

  /** Ancestor folders of a relative path, root first ('' then 'a' then 'a/b'). */
  private static ancestors(relPath: string): string[] {
    const parts = relPath.split('/')
    parts.pop()
    const out = ['']
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      out.push(acc)
    }
    return out
  }

  /**
   * Whether a path is ignored. Checks the always-skipped folders along the path and the
   * `.gitignore` rules of every ancestor folder.
   */
  async isIgnored(relPath: string, isDir: boolean): Promise<boolean> {
    if (!relPath) return false
    const parts = relPath.split('/')
    if (parts.some((part, i) => (i < parts.length - 1 || isDir) && ALWAYS_SKIPPED_DIRS.has(part))) return true
    // A path inside an ignored folder is ignored (git does not look inside it)
    let acc = ''
    for (let i = 0; i < parts.length - 1; i++) {
      acc = acc ? `${acc}/${parts[i]}` : parts[i]!
      if (await this.matches(acc, true)) return true
    }
    return this.matches(relPath, isDir)
  }

  /** The rules' verdict for one path, without looking at its parents. */
  async matches(relPath: string, isDir: boolean): Promise<boolean> {
    let ignored = false
    for (const dir of IgnoreRules.ancestors(relPath)) {
      const layer = await this.layerFor(dir)
      if (!layer) continue
      const sub = layer.base ? relPath.slice(layer.base.length + 1) : relPath
      const result = layer.ig.test(isDir ? `${sub}/` : sub)
      if (result.ignored) ignored = true
      else if (result.unignored) ignored = false
    }
    return ignored
  }
}

/**
 * Walks `root` breadth first and returns the indexable files. Ignored folders are never entered.
 * `startDir` walks only a subtree (used when a folder appears while watching).
 */
export async function walkIndexableFiles(
  root: string,
  rules: IgnoreRules,
  limits: WalkLimits = DEFAULT_WALK_LIMITS,
  startDir = '',
): Promise<WalkResult> {
  const files: WalkedFile[] = []
  const dirs: string[] = []
  let truncated = false
  let queue = [startDir]

  while (queue.length > 0) {
    const next: string[] = []
    for (const dirRel of queue) {
      if (dirs.length >= limits.maxDirs) {
        truncated = true
        break
      }
      dirs.push(dirRel)
      let entries: import('node:fs').Dirent[]
      try {
        entries = await readdir(dirRel ? join(root, dirRel) : root, { withFileTypes: true })
      } catch {
        continue
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const entry of entries) {
        if (entry.isSymbolicLink()) continue
        const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name
        if (entry.isDirectory()) {
          if (ALWAYS_SKIPPED_DIRS.has(entry.name)) continue
          if (await rules.matches(rel, true)) continue
          next.push(rel)
        } else if (entry.isFile()) {
          if (!isIndexableFileName(rel)) continue
          if (await rules.matches(rel, false)) continue
          if (files.length >= limits.maxFiles) {
            truncated = true
            continue
          }
          try {
            const info = await stat(join(root, rel))
            if (info.size > limits.maxFileBytes) continue
            files.push({ rel, size: info.size, mtimeMs: info.mtimeMs })
          } catch {
            // vanished meanwhile
          }
        }
      }
      if (files.length >= limits.maxFiles && truncated) break
    }
    queue = next
    if (files.length >= limits.maxFiles && truncated) break
  }
  return { files, dirs, truncated }
}

/** Whether a buffer looks like text (no NUL bytes in its first 8 KB). */
export function looksLikeText(buffer: Buffer): boolean {
  const n = Math.min(buffer.length, 8192)
  for (let i = 0; i < n; i++) if (buffer[i] === 0) return false
  return true
}
