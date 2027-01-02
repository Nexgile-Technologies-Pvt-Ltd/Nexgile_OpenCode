/** A made-up Git host, the folder of a person, and the folder of a thread in the cloud that both come from it. */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { CoworkThread } from '@nexgile/platform-client/schemas/cowork-threads'
import type { CoworkThreadPatch } from '@nexgile/platform-client/schemas/cowork-threads-api'
import type { SentChanges } from '../../src/cloud/folder'

const ENV = { PATH: process.env.PATH ?? '', HOME: '/nowhere', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Made Up', GIT_AUTHOR_EMAIL: 'made-up@shop.test', GIT_COMMITTER_NAME: 'Made Up', GIT_COMMITTER_EMAIL: 'made-up@shop.test' }

export class Folder {
  constructor(readonly path: string) {}

  git(...args: string[]): string {
    return this.bytes(args).toString('utf8').trim()
  }

  bytes(args: string[], input?: Buffer): Buffer {
    const done = Bun.spawnSync(['git', ...args], { cwd: this.path, env: ENV, ...(input ? { stdin: input } : {}) })
    if (done.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr.toString()}`)
    return Buffer.from(done.stdout)
  }

  write(files: Record<string, string | Uint8Array>): this {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(this.path, name)), { recursive: true })
      writeFileSync(join(this.path, name), text)
    }
    return this
  }

  read(name: string): string { return readFileSync(join(this.path, name), 'utf8') }

  commit(words: string): string {
    this.git('add', '-A')
    this.git('commit', '-q', '-m', words)
    return this.git('rev-parse', 'HEAD')
  }

  /** As `git status` shows it: one line for each file */
  get status(): string[] { return this.bytes(['status', '--porcelain=v1', '--untracked-files=all']).toString('utf8').split('\n').filter(Boolean) }
}

export interface Repos {
  host: Folder
  /** The folder of the person, at the newest commit of `main` */
  mine: Folder
  clone(name: string): Folder
  /** What a thread makes in its own folder: with `sent` when changes came along, then `work` */
  thread(work: (folder: Folder) => void, sent?: SentChanges | null): CoworkThreadPatch
  end(): void
}

export function makeRepos(files: Record<string, string | Uint8Array>): Repos {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'nexgile-cloud-test-')))
  const at = (name: string) => { mkdirSync(join(home, name), { recursive: true }); return new Folder(join(home, name)) }
  const host = at('host.git')
  host.git('init', '-q', '--bare', '--initial-branch=main')
  host.git('config', 'uploadpack.allowAnySHA1InWant', 'true')
  const clone = (name: string): Folder => {
    const folder = at(name)
    // Git for Windows gives files the line ends of Windows; the test about them asks for that itself
    folder.git('clone', '-q', '-c', 'core.autocrlf=false', host.path, '.')
    // The program runs Git without the settings of a person; the tests must not ask who they are
    folder.git('config', 'user.name', 'Made Up')
    folder.git('config', 'user.email', 'made-up@shop.test')
    return folder
  }
  const first = at('first')
  first.git('init', '-q', '--initial-branch=main')
  first.write(files).commit('Begin')
  first.git('remote', 'add', 'origin', host.path)
  first.git('push', '-q', 'origin', 'main')
  let number = 0
  return {
    host,
    mine: clone('mine'),
    clone,
    thread(work, sent = null) {
      const folder = clone(`thread-${++number}`)
      const patchOf = (from: string, to: string) => {
        const bytes = folder.bytes(['diff', '--binary', '--full-index', '--no-renames', from, to])
        return bytes.length ? { encoding: 'base64' as const, text: bytes.toString('base64') } : null
      }
      const tree = () => { folder.git('add', '-A'); return folder.git('write-tree') }
      if (sent) {
        folder.git('checkout', '-q', '--detach', sent.baseCommit)
        folder.bytes(['apply', '--index', '--binary', '-'], Buffer.from(sent.patch, sent.encoding === 'base64' ? 'base64' : 'utf8'))
      }
      const base = folder.git('rev-parse', 'HEAD')
      const begun = tree()
      work(folder)
      return { state: 'read', notice: null, thread: madeUpThread(), base: 'main', baseCommit: base, sent: patchOf(base, begun), patch: patchOf(begun, tree()), tooLarge: false }
    },
    end: () => rmSync(home, { recursive: true, force: true }),
  }
}

export const THREAD_ID = '0198a1b2-c3d4-7e5f-8a6b-1c2d3e4f5a6b'

export function madeUpThread(more: Partial<CoworkThread> = {}): CoworkThread {
  const at = '2026-12-31T12:00:00.000Z'
  return {
    id: THREAD_ID, title: 'Export in the time zone of the shop', state: 'finished', since: at, version: 1, door: 'cli', from: null, fromUrl: null,
    person: { userId: '01936f3c-7a2b-7c4d-8e5f-60718293a4b1', name: 'Eddie Editor' }, service: false,
    workspace: { id: '01936f3c-7a2b-7c4d-8e5f-60718293a4b2', name: 'shop-demo', choice: 'holds_repository' }, repository: 'acme/shop',
    link: 'https://cloud.test/o/acme-dev/agents/w/1', waitsFor: null, pause: null, question: null, report: null, error: null, stoppedBy: null, permissionMode: 'guarded', openPullRequest: false,
    baseBranch: 'main', branch: null, pullRequest: null, budgetUsd: 5, costUsd: 0.52, costKnown: true, createdAt: at, startedAt: at, endedAt: at, updatedAt: at, ...more,
  }
}
