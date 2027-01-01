/**
 * The shop as a Git repository of 60 commits, the same ones on every machine. This repository holds its files as they are
 * today and `depth-shop.history.json`: which commit added a file, and which words a commit changed. An earlier state of a
 * file is what comes out when the later changes are taken back.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HISTORY_FILE, SHOP_CODE_DIR } from './places.ts'

export interface Commit {
  at: string
  by: string
  message: string
  add?: string[]
  /** `from` was there before the commit, `to` is there since. */
  change?: Array<{ file: string; from: string; to: string }>
}
export interface History {
  people: Record<string, string>
  commits: Commit[]
}

/** A test is stored under this ending, so that the tests of Nexgile OpenCode do not run it. */
const STORED = '.fixture'
const inRepository = (file: string): string => (file.endsWith(STORED) ? file.slice(0, -STORED.length) : file)

export const readHistory = (): History => JSON.parse(readFileSync(HISTORY_FILE, 'utf8')) as History

export const shopFiles = (): string[] =>
  readdirSync(SHOP_CODE_DIR, { recursive: true, withFileTypes: true }).filter(f => f.isFile() && !f.parentPath.includes('node_modules')).map(f => join(f.parentPath, f.name).slice(SHOP_CODE_DIR.length + 1).replaceAll('\\', '/')).toSorted()

/** What each commit writes: every file that it adds or changes, with its whole text at that time. */
export function statesOf(history: History, today: (file: string) => string): Array<Map<string, string>> {
  const states = history.commits.map(() => new Map<string, string>())
  const later = new Map<string, string>()
  const textOf = (file: string): string => later.get(file) ?? today(file)
  for (const [i, commit] of [...history.commits.entries()].toReversed()) {
    for (const { file, from, to } of (commit.change ?? []).toReversed()) {
      const text = textOf(file)
      if (text.split(to).length !== 2) throw new Error(`commit ${i + 1} (${commit.message}): its words stand ${text.split(to).length - 1} times in ${file}`)
      if (!states[i]!.has(file)) states[i]!.set(file, text)
      later.set(file, text.replace(to, () => from))
    }
    for (const file of commit.add ?? []) states[i]!.set(file, textOf(file))
  }
  return states
}

/** Input of `git fast-import`. */
function stream(history: History, states: ReadonlyArray<ReadonlyMap<string, string>>): Buffer {
  const parts: Buffer[] = []
  const data = (text: string): void => {
    const bytes = Buffer.from(text)
    parts.push(Buffer.from(`data ${bytes.length}\n`), bytes, Buffer.from('\n'))
  }
  for (const [i, commit] of history.commits.entries()) {
    const who = `${history.people[commit.by]} ${Date.parse(commit.at) / 1_000} +0000`
    parts.push(Buffer.from(`commit refs/heads/main\nauthor ${who}\ncommitter ${who}\n`))
    data(`${commit.message}\n`)
    for (const [file, text] of [...states[i]!].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
      parts.push(Buffer.from(`M 100644 inline ${inRepository(file)}\n`))
      data(text)
    }
  }
  return Buffer.concat(parts)
}

export function git(dir: string, args: string[], input?: Buffer): string {
  const run = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'maintenance.auto=false', '-c', 'core.autocrlf=false', ...args], { cwd: dir, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 })
  if (run.status !== 0) throw new Error(`git ${args[0]} failed in ${dir}: ${(run.stderr || run.error?.message || '').slice(0, 600)}`)
  return run.stdout.trim()
}

/** Makes the repository anew in `dir`, with the files of today beside it. Returns its newest commit. */
export function buildShopRepository(dir: string): string {
  const history = readHistory()
  const input = stream(history, statesOf(history, file => readFileSync(join(SHOP_CODE_DIR, file), 'utf8').replaceAll('\r\n', '\n')))
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  git(dir, ['init', '--quiet', '--initial-branch=main'])
  git(dir, ['fast-import', '--quiet'], input)
  git(dir, ['reset', '--quiet', '--hard', 'main'])
  return git(dir, ['rev-parse', 'HEAD'])
}

/** What the history of the repository says, as somebody reads it who asks why a line is there: each commit with its number, day, author, words and changes. */
export function shopHistory(history: History = readHistory()): string {
  const dir = mkdtempSync(join(tmpdir(), 'shop-history-'))
  try {
    buildShopRepository(dir)
    const numbers = git(dir, ['log', '--reverse', '--format=%h']).split('\n')
    return history.commits
      .map((c, i) => [
        `commit ${numbers[i]}, ${c.at.slice(0, 10)}, ${history.people[c.by]!.replace(/\s*<.*$/, '')}: ${c.message}`,
        ...(c.add?.length ? [`  added ${c.add.map(inRepository).join(', ')}`] : []),
        ...(c.change ?? []).map(({ file, from, to }) => `  changed ${inRepository(file)}\n  - ${from.replaceAll('\n', '\n  - ')}\n  + ${to.replaceAll('\n', '\n  + ')}`),
      ].join('\n'))
      .join('\n\n')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
