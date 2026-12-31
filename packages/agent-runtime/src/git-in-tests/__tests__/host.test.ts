/** The Git server in the memory, held against the real program of Git. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NO_ID, packOf, pushBody, readAdvertised, readBatch, readPushed } from '../../git/index.ts'
import { MadeUpRepository } from '../../git/__tests__/made-up-repository.ts'
import { createGitHost } from '../index.ts'

const NOW = new Date('2027-02-01T09:00:00Z')
let clock = NOW.getTime()
const host = createGitHost([{
  name: 'acme/shop', files: { 'README.md': 'A shop.\n', 'src/price.js': 'export const price = 1\n', 'src/deep/er/one.txt': 'here\n', 'run.sh': '#!/bin/sh\necho hello\n' },
  issues: [{ number: '214', title: 'A lamp costs too much', text: '190 in place of 119' }], checks: [{ name: 'tests', red_first: 1, words: 'price.test.js failed' }],
  comments: [{ author: 'mia', text: 'Why?', file: 'src/price.js', line: 1 }],
}], { now: () => new Date(clock) })

let server: ReturnType<typeof Bun.serve>
const dir = mkdtempSync(join(tmpdir(), 'git-host-'))
beforeAll(() => {
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: (request) => host.fetch(request.url.replace(/^http:\/\/[^/]+/, 'https://git.example.test'), { method: request.method, headers: request.headers, ...(request.method === 'POST' && { body: request.body }) }) })
})
afterAll(() => {
  void server.stop(true)
  rmSync(dir, { recursive: true, force: true })
})
// the server runs in this program, so nothing here may hold it up
const git = (cwd: string, ...args: string[]): Promise<string> => new Promise((resolve, reject) => {
  const child = spawn('git', args, { cwd, env: { PATH: process.env.PATH!, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', GIT_AUTHOR_NAME: 'A', GIT_AUTHOR_EMAIL: 'agent@runtime.invalid', GIT_COMMITTER_NAME: 'A', GIT_COMMITTER_EMAIL: 'agent@runtime.invalid' } })
  let said = ''
  child.stdout.on('data', (part: Buffer) => (said += part.toString()))
  child.stderr.on('data', (part: Buffer) => (said += part.toString()))
  child.on('close', (code) => (code === 0 ? resolve(said.trim()) : reject(new Error(`git ${args.join(' ')}: ${said}`))))
})
const address = () => `http://127.0.0.1:${server.port}/acme/shop.git`
const shop = host.repository('ACME/shop')!

describe('a repository in the memory', () => {
  test('is cloned by the real program, whole and in a short copy', async () => {
    shop.git.change('main', { 'src/price.js': 'export const price = 2\n' }, 'Dearer', NOW)
    await git(dir, 'clone', '-q', address(), 'whole')
    expect(readFileSync(join(dir, 'whole/src/deep/er/one.txt'), 'utf8')).toBe('here\n')
    expect(await git(join(dir, 'whole'), 'rev-list', '--count', 'HEAD')).toBe('2')
    expect(await git(join(dir, 'whole'), 'fsck', '--strict')).not.toContain('error')
    await git(dir, 'clone', '-q', '--depth', '1', '--single-branch', address(), 'short')
    expect(await git(join(dir, 'short'), 'rev-list', '--count', 'HEAD')).toBe('1')
    expect(await git(join(dir, 'short'), 'status', '--porcelain')).toBe('')
    expect(await git(join(dir, 'short'), 'ls-files', '-s', 'run.sh')).toStartWith('100755')
  })

  test('gives only what is new, also to a short copy, and the rest when somebody asks for it', async () => {
    shop.git.change('main', { 'src/new.js': '1\n' }, 'New', NOW)
    await git(join(dir, 'whole'), 'pull', '-q')
    expect(existsSync(join(dir, 'whole/src/new.js'))).toBe(true)
    await git(join(dir, 'short'), 'fetch', '-q')
    expect(await git(join(dir, 'short'), 'rev-list', '--count', 'origin/main')).toBe('2')
    await git(join(dir, 'short'), 'fetch', '-q', '--unshallow')
    expect(await git(join(dir, 'short'), 'rev-list', '--count', 'origin/main')).toBe('3')
  })

  test('takes a push of the Runtime, and none that leaves out what others have pushed', async () => {
    const at = join(dir, 'whole')
    await git(at, 'switch', '-q', '-c', 'agent/lamp')
    await Bun.write(join(at, 'src/price.js'), 'export const price = 3\n')
    await git(at, 'commit', '-qam', 'Right')
    const head = await git(at, 'rev-parse', 'HEAD')
    const push = (from: string, to: string, ids: string[]) => {
      const box = new MadeUpRepository()
      try {
        const objects = [...readBatch(box.run(['-C', at, 'cat-file', '--batch'], ids.map((id) => `${id}\n`).join('')).out).values()].map((one) => one!)
        return host.fetch('https://git.example.test/acme/shop.git/git-receive-pack', { method: 'POST', body: Buffer.from(pushBody({ from, to, ref: 'refs/heads/agent/lamp', can: ['side-band-64k'] }, packOf(objects))) })
      } finally {
        box.end()
      }
    }
    const ids = (await git(at, 'rev-list', '--objects', '--no-object-names', 'origin/main..HEAD')).split('\n')
    const lacking = readPushed(new Uint8Array(await (await push(NO_ID, head, ids.slice(0, 1))).arrayBuffer()), 'refs/heads/agent/lamp')
    expect(lacking).toEqual({ kind: 'refused', why: 'missing necessary objects' })
    expect(readPushed(new Uint8Array(await (await push(NO_ID, head, ids)).arrayBuffer()), 'refs/heads/agent/lamp')).toEqual({ kind: 'done' })
    expect(shop.git.filesOf(shop.tipOf('agent/lamp')!)['src/price.js']).toBe('export const price = 3\n')
    expect(readPushed(new Uint8Array(await (await push(NO_ID, head, ids)).arrayBuffer()), 'refs/heads/agent/lamp')).toEqual({ kind: 'refused', why: 'fetch first' })
    const said = readAdvertised(new Uint8Array(await (await host.fetch('https://git.example.test/acme/shop.git/info/refs?service=git-upload-pack')).arrayBuffer()), 'git-upload-pack')
    expect([said.mainBranch, said.refs.get('refs/heads/agent/lamp')]).toEqual(['main', head])
  })

  test('says after a push what the test has written: red as often as it says, then green', async () => {
    const tip = shop.tipOf('agent/lamp')!
    expect(shop.checksOf(tip)).toEqual([{ id: 1, name: 'tests', state: 'running', words: 'price.test.js failed' }])
    clock += 61_000
    expect(shop.checksOf(tip)[0]!.state).toBe('red')
    const opened = shop.open({ title: 'Right price', text: '', branch: 'agent/lamp', into: 'main' })
    expect(opened).toMatchObject({ number: '215', state: 'open', comments: [{ author: 'mia', file: 'src/price.js' }] })
    expect(shop.open({ title: 'Again', text: '', branch: 'agent/lamp', into: 'main' })).toBe('A pull request already exists for agent/lamp.')
    expect(shop.open({ title: 'Nothing', text: '', branch: 'main', into: 'main' })).toBe('No commits between main and main')
  })
})
