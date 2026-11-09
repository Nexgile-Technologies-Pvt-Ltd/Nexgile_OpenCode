/**
 * File helpers shared by the `#folder` and `#repository` context providers: list a
 * folder (respecting .gitignore inside a git repository), read text files within a
 * budget, and run git without a shell.
 */

import { execFile } from 'node:child_process'
import { open, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

/** Folders never worth listing or reading. */
const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.hg', '.svn', 'dist', 'build', 'out', '.next', '.nuxt', '.turbo', '.cache',
  '__pycache__', '.venv', 'venv', '.tox', '.mypy_cache', '.pytest_cache', 'target', 'coverage', '.idea', '.gradle',
])

/** Longest run of git, so a huge repository can't hang the composer. */
const GIT_TIMEOUT_MS = 15_000

export interface GitOutput {
  ok: boolean
  stdout: string
  stderr: string
}

/** `git -C dir …` without a shell; never throws. */
export function git(dir: string, args: string[], maxBuffer = 32 * 1024 * 1024): Promise<GitOutput> {
  return new Promise((done) => {
    execFile('git', ['-C', dir, ...args], { timeout: GIT_TIMEOUT_MS, maxBuffer, windowsHide: true }, (error, stdout, stderr) => {
      done({ ok: !error, stdout: String(stdout ?? ''), stderr: String(stderr ?? '').trim() || (error ? error.message : '') })
    })
  })
}

/** Top folder of the git repository holding `dir`, or null. */
export async function gitTopLevel(dir: string): Promise<string | null> {
  const result = await git(dir, ['rev-parse', '--show-toplevel'])
  return result.ok && result.stdout.trim() ? resolve(result.stdout.trim()) : null
}

/**
 * Resolve a typed path: `~` is the home folder, a relative path is taken from the
 * session's working directory (or the home folder when the session has none).
 */
export function resolveUserPath(input: string, baseDir: string | undefined): string {
  let path = input.trim()
  if (path === '~') path = homedir()
  else if (path.startsWith('~/') || path.startsWith('~\\')) path = join(homedir(), path.slice(2))
  if (isAbsolute(path)) return resolve(path)
  return resolve(baseDir ?? homedir(), path)
}

export interface ListedFiles {
  /** Paths relative to the listed folder, `/`-separated, sorted */
  files: string[]
  /** True when the listing stopped at `maxFiles` */
  truncated: boolean
  /** True when .gitignore rules were applied (git ls-files) */
  gitAware: boolean
}

/**
 * Files under `dir`. Inside a git repository: tracked and untracked-but-not-ignored files
 * (`git ls-files -co --exclude-standard`); elsewhere a walk that skips build and dependency folders.
 */
export async function listFiles(dir: string, maxFiles = 2000): Promise<ListedFiles> {
  const fromGit = await git(dir, ['ls-files', '-co', '--exclude-standard', '--', '.'])
  if (fromGit.ok) {
    const all = [...new Set(fromGit.stdout.split('\n').map(line => line.trim()).filter(Boolean))].sort()
    return { files: all.slice(0, maxFiles), truncated: all.length > maxFiles, gitAware: true }
  }

  const files: string[] = []
  let truncated = false
  async function walk(current: string, depth: number): Promise<void> {
    if (truncated || depth > 12) return
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (files.length >= maxFiles) {
        truncated = true
        return
      }
      const full = join(current, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) await walk(full, depth + 1)
      } else if (entry.isFile()) {
        files.push(relative(dir, full).split(sep).join('/'))
      }
    }
  }
  await walk(dir, 0)
  return { files: files.sort(), truncated, gitAware: false }
}

export interface TextFileRead {
  text: string
  /** The file was longer than the cap and was cut */
  cut: boolean
}

/**
 * Read a file as UTF-8 text, at most `maxBytes`. Returns null for binaries (a NUL byte
 * in the first 8 KB, the heuristic git uses) and unreadable files.
 */
export async function readTextFile(path: string, maxBytes: number): Promise<TextFileRead | null> {
  let handle
  try {
    handle = await open(path, 'r')
    const size = (await handle.stat()).size
    const length = Math.min(size, maxBytes)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, 0)
    if (buffer.subarray(0, 8192).includes(0)) return null
    let text = buffer.toString('utf-8')
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
    // Cutting mid-character leaves a replacement char at the end; drop it.
    if (size > maxBytes) text = text.replace(/�+$/, '')
    return { text, cut: size > maxBytes }
  } catch {
    return null
  } finally {
    await handle?.close().catch(() => {})
  }
}

export async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Cut text to `maxChars`, with a note saying how much was left out. */
export function capText(text: string, maxChars: number, what = 'output'): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, maxChars)}\n… [${what} cut at ${maxChars.toLocaleString('en-US')} of ${text.length.toLocaleString('en-US')} characters]`
}

/** Hide credentials in a git remote URL (`https://user:token@host` → `https://***@host`). */
export function redactUrlCredentials(value: string): string {
  return value.replace(/([a-z][a-z0-9+.-]*:\/\/)([^\s/@]+)@/gi, '$1***@')
}
