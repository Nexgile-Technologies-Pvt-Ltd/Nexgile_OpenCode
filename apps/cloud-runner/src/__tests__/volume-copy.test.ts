/**
 * MCH-1: the volume of a thread's machine, a copy of its workspace's, which the runner cleans and makes its own
 * (`volume.ts` with `copyOf`, `volume-copy.ts`). Real folders and a real Git.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { THREAD_COPY_HOME_FOLDERS, THREAD_COPY_KEEPS, THREAD_COPY_LEAVES } from '@nexgile/platform-client/internal'
import { setLogWriters } from '../log.ts'
import { TOOL_FOLDERS } from '../tool-folders.ts'
import { cleanCopy, COPY_MARKER_FILE, withoutCredentials } from '../volume-copy.ts'
import { claimVolume, VOLUME_IDENTITY_FILE, VOLUME_LEASE_FILE, VolumeClaimError, type ClaimVolumeOptions } from '../volume.ts'

const WS = '6f0c5c2e-3c55-4c1e-9d7b-1b1f2a3b4c5d'
const THREAD = '0b8d7a1c-1111-4222-8333-944455566677'
const RUNNER_A = '11111111-1111-4111-8111-111111111111'
const RUNNER_B = '22222222-2222-4222-8222-222222222222'

let data: string
let lines: string[]
let restore: () => void
beforeEach(() => {
  // where it really lies, as Git writes it: macOS has its temporary folder behind a link
  data = mkdtempSync(join(realpathSync(tmpdir()), 'runner-copy-'))
  lines = []
  restore = setLogWriters({ info: l => lines.push(l), warn: l => lines.push(l), error: l => lines.push(l) })
})
afterEach(() => {
  restore()
  rmSync(data, { recursive: true, force: true })
})

const at = (path: string) => join(data, path)
const put = (path: string, text = 'x') => {
  mkdirSync(dirname(at(path)), { recursive: true })
  writeFileSync(at(path), text)
}
const opts = (extra: Partial<ClaimVolumeOptions> = {}): ClaimVolumeOptions => ({ dataDir: data, configDir: at('config'), workspaceId: THREAD, copyOf: WS, runnerId: RUNNER_A, ...extra })
const identity = () => JSON.parse(readFileSync(at(VOLUME_IDENTITY_FILE), 'utf8'))
const events = (name: string) => lines.filter(l => l.includes(` ${name} `)).map(l => JSON.parse(l.slice(l.indexOf('{'))))

function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(['git', '-c', 'user.name=T', '-c', 'user.email=t@example.test', '-c', 'init.defaultBranch=main', ...args], { cwd: at(cwd), env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' } })
  if (run.exitCode !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`)
  return run.stdout.toString().trim()
}

/** The identity that the workspace's own runner wrote. */
const ofTheWorkspace = () => put(VOLUME_IDENTITY_FILE, JSON.stringify({ formatVersion: 1, workspaceId: WS, createdAt: '2026-12-01T00:00:00.000Z' }))

describe('what a copy keeps', () => {
  it('the folders of the home folder are those that commands may write, and the caches', () => {
    expect([...THREAD_COPY_HOME_FOLDERS].sort()).toEqual(['.cache', ...TOOL_FOLDERS].sort())
  })

  it('what is left out of a kept folder lies in one, and is not the folder itself', () => {
    for (const leave of THREAD_COPY_LEAVES) expect({ leave, inside: THREAD_COPY_KEEPS.some(keep => leave.startsWith(`${keep}/`)) }).toEqual({ leave, inside: true })
  })

  it('the code, the packages, the caches and the programs stay; everything that is not on the list goes', () => {
    const stays = ['workspace/org/project/repo/node_modules/left-pad/index.js', 'workspace/org/project/repo/.env', 'home/.cache/uv/a', 'home/.npm/_cacache/b', 'home/go/pkg/mod/c', 'home/.local/bin/d', 'home/.cargo/registry/e', 'home/.gradle/caches/f', 'system/usr/bin/jq', 'system/var/lib/dpkg/status', 'side-services/settings/services.json', 'side-services/data/postgres/16/PG_VERSION', '.kept-by-the-caller']
    const goes = ['config/credentials.enc', 'config/projects/p/threads/t/worktree/a.ts', 'config/projects/p/chat.jsonl', 'home/.claude/.credentials.json', 'home/.claude.json', 'home/.bash_history', 'home/.ssh/id_ed25519', 'home/.config/gh/hosts.yml', 'home/.netrc', 'home/.npmrc', 'home/.git-credentials', 'tmp/x', 'containers/docker.img', 'side-services/a-new-folder/x', 'a-new-folder-of-a-later-version/x']
    for (const path of [...stays, ...goes, ...THREAD_COPY_LEAVES]) put(path)
    const { removed } = cleanCopy(data, ['.kept-by-the-caller'])
    for (const path of stays) expect({ path, there: existsSync(at(path)) }).toEqual({ path, there: true })
    for (const path of [...goes, ...THREAD_COPY_LEAVES]) expect({ path, there: existsSync(at(path)) }).toEqual({ path, there: false })
    expect(removed).toContain('config')
    expect(removed).toContain('home/.cargo/credentials.toml')
    // A second pass has nothing to do
    expect(cleanCopy(data, ['.kept-by-the-caller']).removed).toEqual([])
  })

  it('a link in the place of a kept folder goes, and what it leads to stays', () => {
    const outside = mkdtempSync(join(tmpdir(), 'runner-copy-outside-'))
    try {
      writeFileSync(join(outside, 'file'), 'x')
      mkdirSync(at('home'))
      symlinkSync(outside, at('home/.cache'))
      symlinkSync(outside, at('config'))
      cleanCopy(data, [])
      expect(existsSync(at('home/.cache'))).toBe(false)
      expect(existsSync(at('config'))).toBe(false)
      expect(existsSync(join(outside, 'file'))).toBe(true)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('the repositories of a copy', () => {
  const repo = 'workspace/org/project/repo'
  beforeEach(() => {
    put(`${repo}/a.txt`, 'one\n')
    git(repo, 'init', '-q')
    git(repo, 'add', '.')
    git(repo, 'commit', '-qm', 'one')
  })

  it('other threads\' worktrees and branches go, in loose and packed refs; the checkout and its own branches stay', () => {
    const base = git(repo, 'rev-parse', 'HEAD')
    git(repo, 'branch', 'feature/mine')
    git(repo, 'tag', '-a', 'v1', '-m', 'v1')
    mkdirSync(at('config/threads'), { recursive: true })
    git(repo, 'worktree', 'add', '-q', '-b', 'nexgile/packed', at('config/threads/packed'))
    git(repo, 'pack-refs', '--all')
    git(repo, 'worktree', 'add', '-q', '-b', 'nexgile/loose', at('config/threads/loose'))
    git(repo, 'worktree', 'add', '-q', '-b', 'inside', at(`${repo}/.worktrees/inside`))
    expect(cleanCopy(data, [])).toMatchObject({ branches: 2 })
    expect(git(repo, 'for-each-ref', '--format=%(refname:short)').split('\n').sort()).toEqual(['feature/mine', 'inside', 'main', 'v1'])
    expect(git(repo, 'worktree', 'list', '--porcelain').match(/^worktree /gm)).toHaveLength(2)
    expect(git(repo, 'rev-parse', 'HEAD', 'v1^{commit}')).toBe(`${base}\n${base}`)
    expect(git(repo, 'status', '--porcelain', '--untracked-files=no')).toBe('')
    git(repo, 'fsck', '--strict')
  })

  it('a thread in the middle of a rebase loses its branch too, and a checkout in the middle of one keeps its own', () => {
    git(repo, 'branch', 'nexgile/rebasing')
    for (const [branch, text] of [['main', 'two\n'], ['nexgile/rebasing', 'three\n']] as const) {
      git(repo, 'checkout', '-q', branch)
      put(`${repo}/a.txt`, text)
      git(repo, 'commit', '-qam', text.trim())
    }
    git(repo, 'checkout', '-q', '-b', 'mine')
    expect(() => git(repo, 'rebase', 'main')).toThrow()
    mkdirSync(at('config'), { recursive: true })
    git(repo, 'worktree', 'add', '-q', at('config/thread'), 'nexgile/rebasing')
    const thread = Bun.spawnSync(['git', '-c', 'user.name=T', '-c', 'user.email=t@example.test', 'rebase', 'main'], { cwd: at('config/thread') })
    expect(thread.exitCode).not.toBe(0)
    expect(cleanCopy(data, []).branches).toBe(1)
    expect(git(repo, 'for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').sort()).toEqual(['main', 'mine'])
    // The person's own rebase can still be ended
    expect(git(repo, 'status')).toContain('rebase')
    git(repo, 'rebase', '--abort')
    expect(git(repo, 'branch', '--show-current')).toBe('mine')
  })

  it('credentials in the settings of a repository and of its submodules go; the rest of the file stays byte for byte', () => {
    git(repo, 'remote', 'add', 'origin', 'https://someone:not-a-real-secret@git.example.test/a/b.git')
    git(repo, 'config', 'http.https://git.example.test/.extraheader', 'AUTHORIZATION: basic not-a-real-secret')
    git(repo, 'config', 'credential.helper', 'store --file=/tmp/not-a-real-secret')
    git(repo, 'config', 'core.hooksPath', '.husky')
    put(`${repo}/.git/modules/lib/config`, '[core]\n\tworktree = ../../../lib\n[remote "origin"]\n\turl = ssh://git:not-a-real-secret@git.example.test/lib.git\n')
    put(`${repo}/.git/FETCH_HEAD`, `${'0'.repeat(40)}\t\tbranch 'main' of https://x:not-a-real-secret@git.example.test/a/b\n`)
    expect(cleanCopy(data, []).settings).toBe(2)
    expect(git(repo, 'remote', 'get-url', 'origin')).toBe('https://git.example.test/a/b.git')
    expect(git(repo, 'config', 'core.hooksPath')).toBe('.husky')
    expect(Bun.spawnSync(['grep', '-r', 'not-a-real-secret', data]).stdout.toString()).toBe('')
  })

  it('links that the workspace left where the cleaning writes and removes lead nowhere', () => {
    const outside = mkdtempSync(join(tmpdir(), 'runner-copy-outside-'))
    try {
      mkdirSync(join(outside, 'folder'))
      writeFileSync(join(outside, 'folder/config'), '[credential]\n\thelper = x\n')
      writeFileSync(join(outside, 'file'), 'as it was')
      put(`${repo}/.git/config`, '[remote "origin"]\n\turl = https://x:not-a-real-secret@git.example.test/a/b.git\n')
      symlinkSync(join(outside, 'file'), at(`${repo}/.git/config.nexgile`))
      for (const name of ['worktrees', 'modules']) {
        rmSync(at(`${repo}/.git/${name}`), { recursive: true, force: true })
        symlinkSync(outside, at(`${repo}/.git/${name}`))
      }
      expect(cleanCopy(data, []).settings).toBe(1)
      expect(readFileSync(at(`${repo}/.git/config`), 'utf8')).toBe('[remote "origin"]\n\turl = https://git.example.test/a/b.git\n')
      expect(readFileSync(join(outside, 'file'), 'utf8')).toBe('as it was')
      expect(readFileSync(join(outside, 'folder/config'), 'utf8')).toContain('helper')
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })

  it.each([
    ['[remote "origin"]\n\turl = git@github.com:a/b.git\n', null],
    ['[remote "origin"]\n\turl = https://github.com/a/b.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n', null],
    ['[url "https://token@git.example.test/"]\n\tinsteadOf = git@git.example.test:\n', '[url "https://git.example.test/"]\n\tinsteadOf = git@git.example.test:\n'],
    ['[credential "https://git.example.test"]\n\thelper = x\n[core]\n\tbare = false\n', '[core]\n\tbare = false\n'],
    ['[http]\n\tproxy = http://me:pw@proxy.example.test:3128\n\tcookieFile = /x\n\tsslVerify = true\n', '[http]\n\tproxy = http://proxy.example.test:3128\n\tsslVerify = true\n'],
  ])('%j', (before, after) => {
    expect(withoutCredentials(before)).toBe(after ?? before)
  })
})

describe('the first start on a copy', () => {
  beforeEach(() => {
    ofTheWorkspace()
    put('config/credentials.enc')
    put('workspace/org/project/repo/a.ts')
  })

  it('cleans it, gives it this workspace\'s identity, and does not wait for the lease of the workspace\'s runner', async () => {
    put(VOLUME_LEASE_FILE, JSON.stringify({ runnerId: RUNNER_B, heartbeatAt: new Date().toISOString() }))
    const claim = await claimVolume(opts({ sleep: async () => { throw new Error('it waited') } }))
    expect(claim.firstStart).toBe(true)
    expect(identity()).toMatchObject({ workspaceId: THREAD })
    expect(existsSync(at('config/credentials.enc'))).toBe(false)
    expect(existsSync(at('workspace/org/project/repo/a.ts'))).toBe(true)
    expect(existsSync(at(COPY_MARKER_FILE))).toBe(false)
    expect(events('volume.copy')).toMatchObject([{ result: 'cleaned', removed: 1, branches: 0, settings: 0 }])
    claim.release()
  })

  it('the second start keeps what the thread made meanwhile', async () => {
    ;(await claimVolume(opts())).release()
    put('config/chat.jsonl')
    const claim = await claimVolume(opts({ runnerId: RUNNER_B }))
    expect(claim.firstStart).toBe(false)
    expect(existsSync(at('config/chat.jsonl'))).toBe(true)
    claim.release()
  })

  it('a start that was cut off in the middle begins again, and then its own lease is respected', async () => {
    put(COPY_MARKER_FILE, '{}')
    put(VOLUME_LEASE_FILE, JSON.stringify({ runnerId: RUNNER_B, heartbeatAt: new Date().toISOString() }))
    let waited = 0
    let now = Date.now()
    const claim = await claimVolume(opts({ now: () => now, sleep: async (ms) => { waited += ms; now += ms } }))
    expect(waited).toBeGreaterThan(60_000)
    expect(existsSync(at('config/credentials.enc'))).toBe(false)
    expect(identity().workspaceId).toBe(THREAD)
    claim.release()
  })

  it('an empty volume is refused with exit 78 and stays empty: a thread never begins without its code', async () => {
    const empty = mkdtempSync(join(tmpdir(), 'runner-copy-empty-'))
    try {
      const error = await claimVolume(opts({ dataDir: empty, configDir: join(empty, 'config') })).then(() => null, (caught: unknown) => caught)
      expect(error).toBeInstanceOf(VolumeClaimError)
      expect(error).toMatchObject({ exitCode: 78, result: 'no_copy' })
      expect(Bun.spawnSync(['ls', '-A', empty]).stdout.toString()).toBe('')
    } finally {
      rmSync(empty, { recursive: true, force: true })
    }
  })

  it('a volume of a third workspace is refused, and so is a copy that nobody announced', async () => {
    const other = await claimVolume(opts({ copyOf: RUNNER_B })).then(() => null, (caught: unknown) => caught)
    expect(other).toMatchObject({ exitCode: 78, result: 'other_workspace' })
    const plain = await claimVolume(opts({ copyOf: undefined })).then(() => null, (caught: unknown) => caught)
    expect(plain).toMatchObject({ exitCode: 78, result: 'other_workspace' })
    expect(existsSync(at('config/credentials.enc'))).toBe(true)
  })

  it('files keep their mode, owner and links', async () => {
    writeFileSync(at('workspace/org/project/repo/run.sh'), '#!/bin/sh\n', { mode: 0o755 })
    symlinkSync('run.sh', at('workspace/org/project/repo/link'))
    ;(await claimVolume(opts())).release()
    if (process.platform !== 'win32') expect(statSync(at('workspace/org/project/repo/run.sh')).mode & 0o777).toBe(0o755)
    expect(readlinkSync(at('workspace/org/project/repo/link'))).toBe('run.sh')
  })
})
