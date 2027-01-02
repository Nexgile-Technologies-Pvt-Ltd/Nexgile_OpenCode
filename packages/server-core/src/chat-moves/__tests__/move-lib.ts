/**
 * CLI-5: a Git host, a folder on the computer and one in the cloud, made with real Git, and a move between them. For the
 * tests of this folder.
 */
import { expect } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import type { KeyDecision, MoveKeyFinding, PackedFolder } from '@nexgile/shared/chat-moves/types'
import { closeFolders, commitsToAskFor, lookAtFolder, openFolders, packFolder } from '../folders'
import { choosePlace, differences, makeFolder, makeSubmodule } from '../git-apply'
import { packedFolder } from '../manifest'
import { PackReader, PackWriter } from '../pack-file'

export const top = realpathSync(mkdtempSync(join(tmpdir(), 'chat-move-')))
const home = join(top, 'home')
export const env = { ...process.env, HOME: home, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-12-31T10:00:00Z', GIT_COMMITTER_DATE: '2026-12-31T10:00:00Z' }
const realHome = process.env.HOME

/** One move starts some sixty programs, and Windows needs ten times as long to start one. */
export const patient = (ms: number): number => (process.platform === 'win32' ? ms * 5 : ms)
/** A place as the app shows it on this computer. */
export const shown = (path: string): string => path.replaceAll('/', sep)

export const git = (dir: string, ...args: string[]) => execFileSync('git', ['-C', dir, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 })
export const put = (dir: string, path: string, content: string | Buffer) => {
  mkdirSync(dirname(join(dir, path)), { recursive: true })
  writeFileSync(join(dir, path), content)
}
export const commit = (dir: string, message: string) => { git(dir, 'add', '-A'); git(dir, 'commit', '-qm', message) }

export function setUp(): void {
  // The test files of one run share this module: each begins with an empty folder and takes it away at its end
  mkdirSync(home, { recursive: true })
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Ana\n\temail = ana@acme.test\n[init]\n\tdefaultBranch = main\n[protocol "file"]\n\tallow = always\n')
  process.env.HOME = home
  process.env.GIT_CONFIG_NOSYSTEM = '1'
}
export function tearDown(): void {
  process.env.HOME = realHome
  delete process.env.GIT_CONFIG_NOSYSTEM
  rmSync(top, { recursive: true, force: true })
  template = null
}

export interface World { computer: string; cloud: string; dir: string }
let worlds = 0
let template: string | null = null

/** Made once and copied then: a repository with some kinds of files, its Git host, and a clone of it. */
function made(): string {
  if (template) return template
  const dir = join(top, 'template')
  const seed = join(dir, 'seed')
  mkdirSync(seed, { recursive: true })
  git(seed, 'init', '-q')
  put(seed, 'README.md', '# Shop\n')
  put(seed, 'src/total.ts', 'export const total = 1\nexport const tax = 2\n')
  put(seed, 'src/old name.ts', `${'// a line that stays\n'.repeat(20)}`)
  put(seed, 'docs/a.md', 'a\n')
  put(seed, 'docs/b.md', 'b\n')
  put(seed, 'run.sh', '#!/bin/sh\necho hi\n')
  put(seed, 'logo.bin', Buffer.from(Array.from({ length: 5_000 }, (_, i) => (i * 37) % 256)))
  put(seed, '.gitignore', 'node_modules/\n.env\n*.log\n')
  chmodSync(join(seed, 'run.sh'), 0o755)
  symlinkSync('README.md', join(seed, 'link.md'))
  commit(seed, 'first')
  put(seed, 'docs/c.md', 'c\n')
  commit(seed, 'second')
  execFileSync('git', ['clone', '-q', '--bare', seed, join(dir, 'origin.git')], { env })
  execFileSync('git', ['clone', '-q', join(dir, 'origin.git'), join(dir, 'clone')], { env, stdio: 'ignore' })
  return (template = dir)
}

/** A Git host, a clone on the computer and one in the cloud. */
export function world(): World {
  const from = made()
  const dir = join(top, `w${++worlds}`)
  mkdirSync(dir)
  for (const name of ['seed', 'origin.git']) cpSync(join(from, name), join(dir, name), { recursive: true, verbatimSymlinks: true })
  const computer = join(dir, 'computer', 'shop-demo')
  const cloud = join(dir, 'cloud', 'shop-demo')
  for (const target of [computer, cloud]) {
    cpSync(join(from, 'clone'), target, { recursive: true, verbatimSymlinks: true })
    git(target, 'remote', 'set-url', 'origin', join(dir, 'origin.git'))
    git(target, 'update-index', '-q', '--refresh')
  }
  git(computer, 'switch', '-qc', 'voucher')
  put(computer, '.env', 'KEY=1\n')
  put(computer, 'node_modules/x/index.js', 'x\n')
  return { computer, cloud, dir }
}

/** Every file with its kind, its right to run and its bytes, without Git's own and the ignored ones. */
export function files(root: string): Record<string, string> {
  const found: Record<string, string> = {}
  const walk = (at: string) => {
    for (const name of readdirSync(join(root, at))) {
      const path = at ? `${at}/${name}` : name
      if (name === '.git' || name === 'node_modules' || name === '.env' || name.endsWith('.log')) continue
      const stat = lstatSync(join(root, path))
      if (stat.isDirectory()) walk(path)
      else if (stat.isSymbolicLink()) found[path] = `-> ${readlinkSync(join(root, path))}`
      else found[path] = `${stat.mode & 0o100 ? 'x' : '-'} ${createHash('sha256').update(readFileSync(join(root, path))).digest('hex')}`
    }
  }
  walk('')
  return found
}

/** Everything under `.git` with its content: nothing may be written there by looking and packing. */
export function gitFolderOf(root: string): Record<string, string> {
  const found: Record<string, string> = {}
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name)
      if (lstatSync(path).isDirectory()) walk(path)
      else found[path] = createHash('sha256').update(readFileSync(path)).digest('hex')
    }
  }
  walk(git(root, 'rev-parse', '--absolute-git-dir').trim())
  walk(git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir').trim())
  return found
}

export const says = (root: string) => ({
  status: git(root, 'status', '--porcelain=v2', '-z'),
  log: git(root, 'log', '--format=%H %s', '-20'),
  diff: git(root, 'diff', '--binary'),
  staged: git(root, 'diff', '--binary', '--cached'),
})

export interface Moved { folder: string; made: string[]; packed: PackedFolder[]; differs: string[]; bytes: number; keys: MoveKeyFinding[]; reader: PackReader }

export async function move(w: World, options: { answers?: Record<string, KeyDecision>; leave?: string[]; checkout?: string | null } = {}): Promise<Moved> {
  const { answers = {}, leave, checkout = w.cloud } = options
  const opened = await openFolders(w.computer)
  const path = join(w.dir, `pack-${Math.random().toString(36).slice(2)}`)
  const writer = await PackWriter.create(path)
  const packed: PackedFolder[] = []
  const allKeys: MoveKeyFinding[] = []
  try {
    for (const [number, folder] of opened.entries()) {
      const { keys } = await lookAtFolder(folder, number)
      allKeys.push(...keys)
      const other = folder.at ? join(w.cloud, folder.at) : checkout
      const has = other && existsSync(join(other, '.git')) ? (await commitsToAskFor(folder.state)).filter(sha => {
        try { return git(other, 'cat-file', '-t', sha).trim() === 'commit' } catch { return false }
      }) : []
      packed.push(await packFolder(writer, folder, { number, has, answers, keys, leave }))
    }
  } finally {
    await closeFolders(opened)
  }
  const bytes = await writer.finish({ folders: packed })
  const reader = await PackReader.open(path)
  const { folders } = reader.manifest as { folders: PackedFolder[] }
  // The other side reads it through this, which drops in silence what it does not know
  expect(packedFolder.array().parse(folders) as PackedFolder[]).toEqual(folders)
  const made: string[] = []
  for (const folder of folders) {
    if (folder.at) {
      made.push(await makeSubmodule(reader, folder, made[folder.inside!]!, checkout ? join(checkout, folder.at) : null))
      continue
    }
    const place = await choosePlace(folder, { checkout, parent: join(w.dir, 'cloud') })
    await makeFolder(reader, folder, place)
    made.push(place.folder)
  }
  const differs: string[] = []
  for (const [i, folder] of folders.entries()) differs.push(...await differences(folder, made[i]!))
  return { folder: made[0]!, made, packed: folders, differs, bytes, keys: allKeys, reader }
}

export const long = (n: number, eol = '\n') => Array.from({ length: n }, (_, i) => `line ${i}`).join(eol) + eol

