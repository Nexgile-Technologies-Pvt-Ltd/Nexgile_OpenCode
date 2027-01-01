import { afterAll, describe, expect, it } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { engineDir, publishEndpoint, readEndpoint, withdrawEndpoint, type EngineEndpoint } from '../engine-endpoint'

const made: string[] = []
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'engine-endpoint-'))
  made.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

const at = { kind: 'terminal', url: 'ws://127.0.0.1:4711', token: 'a-token-that-is-long-enough', version: '1.2.3' } as const
const file = (dir: string) => join(engineDir(dir), 'here.json')
const written = (dir: string) => JSON.parse(readFileSync(file(dir), 'utf8')) as EngineEndpoint
/** What another process wrote that still runs: the parent of this test. */
const byAnother = (dir: string, change: Partial<Record<keyof EngineEndpoint, unknown>> = {}) => {
  const { born: _own, ...mine } = written(dir)
  writeFileSync(file(dir), JSON.stringify({ ...mine, pid: process.ppid, ...change }))
}

describe('where the engine answers (CLI-1)', () => {
  it('lies in a folder and a file that only the person can open, also when the folder was open before', () => {
    const dir = folder()
    mkdirSync(engineDir(dir))
    chmodSync(engineDir(dir), 0o755)
    publishEndpoint(at, dir)
    if (process.platform !== 'win32') {
      expect(statSync(engineDir(dir)).mode & 0o777).toBe(0o700)
      expect(statSync(file(dir)).mode & 0o777).toBe(0o600)
    }
    expect(readdirSync(engineDir(dir))).toEqual(['here.json'])
    expect(written(dir)).toMatchObject({ ...at, pid: process.pid, protocol: 1 })
  })

  it('is read by another process while the engine runs, and no longer once it is gone', () => {
    const dir = folder()
    expect(readEndpoint(dir)).toBeNull()
    publishEndpoint(at, dir)
    byAnother(dir)
    expect(readEndpoint(dir)).toMatchObject({ url: at.url, token: at.token })
    // Killed: its file is still there
    expect(readEndpoint(dir, { runs: () => false, born: () => null })).toBeNull()
    // Its number belongs to another process by now
    byAnother(dir, { born: 5 })
    expect(readEndpoint(dir, { runs: () => true, born: () => 6 })).toBeNull()
    expect(readEndpoint(dir, { runs: () => true, born: () => 5 })).not.toBeNull()
  })

  it.each([
    ['no JSON', '{'],
    ['nothing in it', 'null'],
    ['an address of another computer', { url: 'ws://192.168.0.7:4711' }],
    ['an address with more in it', { url: 'ws://127.0.0.1:4711@elsewhere.test' }],
    ['a token that is none', { token: '' }],
    ['a kind that nobody knows', { kind: 'web' }],
    ['a process that is no number', { pid: '12' }],
  ])('does not follow a file that says %s', (_what, change) => {
    const dir = folder()
    publishEndpoint(at, dir)
    if (typeof change === 'string') writeFileSync(file(dir), change)
    else byAnother(dir, change)
    expect(readEndpoint(dir)).toBeNull()
  })

  it('is taken away by the process that wrote it, never by another', () => {
    const dir = folder()
    withdrawEndpoint(dir)
    publishEndpoint(at, dir)
    byAnother(dir)
    withdrawEndpoint(dir)
    expect(existsSync(file(dir))).toBe(true)
    publishEndpoint(at, dir)
    withdrawEndpoint(dir)
    expect(existsSync(file(dir))).toBe(false)
  })
})

/** Two terminals that open at once, over the lock that a killed engine left behind. */
describe('the lock of the engine', () => {
  it.each([['no lock', null], ['the lock of an engine that was killed', { pid: 2 ** 22 + 1, startedAt: Date.now() - 1000, execName: 'bun' }]])('has one holder of eight that start together, with %s', async (_what, before) => {
    const dir = folder()
    if (before) writeFileSync(join(dir, '.server.lock'), JSON.stringify(before))
    // Each says that it has loaded, takes the lock at the same moment as the others, and holds it until all have said what they got:
    // on a busy computer the last one came when the first had already ended, and both had held it
    const script = `
      import { acquireServerLock } from '${pathToFileURL(join(import.meta.dir, '..', 'headless-start.ts')).href}'
      const words = console[Symbol.asyncIterator]()
      console.log('loaded')
      const start = Number((await words.next()).value)
      while (Date.now() < start) {}
      try { acquireServerLock({ warn: () => {} }); console.log('held') } catch (e) { console.log(e.name) }
      await words.next()
      process.exit()
    `
    const all = Array.from({ length: 8 }, () => {
      const child = Bun.spawn([process.execPath, '--eval', script], { env: { ...process.env, NEXGILE_CONFIG_DIR: dir }, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe' })
      const lines = child.stdout.pipeThrough(new TextDecoderStream()).getReader()
      return { child, exited: child.exited, says: async () => (await lines.read()).value?.trim() }
    })
    const tell = (words: string) => { for (const { child } of all) { child.stdin.write(words); child.stdin.flush() } }
    expect(await Promise.all(all.map(one => one.says()))).toEqual(Array(8).fill('loaded'))
    tell(`${Date.now() + 200}\n`)
    const said = await Promise.all(all.map(one => one.says()))
    tell('end\n')
    expect(said.toSorted()).toEqual([...Array(7).fill('ServerRunningError'), 'held'])
    await Promise.all(all.map((one) => one.exited))
    // Nothing stays behind
    expect(readdirSync(dir)).toEqual([])
  }, 30_000)
})
