/**
 * THR-01-16: a crash while `threads.json` is written keeps a whole file.
 *
 * A child process rewrites a project's `threads.json` as fast as it can, with an index that grows
 * by one thread per write; it is killed (SIGKILL, as a crash) at a different moment each round.
 * After every kill the file is always one whole index, the old or the new one, never half of one.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createProject } from '../../projects/storage.ts'
import { readThreadsIndex, projectThreadsPaths } from '../storage.ts'

let dir: string
let root: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'threads-crash-'))
  root = join(dir, 'workspace')
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const STORAGE = resolve(import.meta.dir, '..', 'storage.ts')

/** A script that writes the index over and over until it is killed. */
function writerScript(slug: string): string {
  const file = join(dir, 'writer.ts')
  writeFileSync(file, `
import { readThreadsIndex, updateThreads } from ${JSON.stringify(STORAGE)}
const root = ${JSON.stringify(root)}
let n = readThreadsIndex(root, ${JSON.stringify(slug)}).threads.length
console.log('ready')
for (;;) {
  updateThreads(root, ${JSON.stringify(slug)}, threads => {
    threads.push({ id: 'thr_' + (n++), title: 'Thread ' + n, task: 'x'.repeat(2000), createdAt: new Date().toISOString(), folder: '', isolation: 'worktree', waitsFor: [], doneWhen: [], labels: [] })
  })
}
`)
  return file
}

describe('threads.json and a crash (THR-01-16)', () => {
  it('is always the old or the new whole file after the writer is killed mid-write', async () => {
    const project = createProject(root, { name: 'Shop' })
    const script = writerScript(project.slug)
    const { threads: file } = projectThreadsPaths(root, project.slug)
    let previous = 0
    let leftovers = 0
    for (let round = 0; round < 6; round++) {
      const child = spawn(process.execPath, [script], { stdio: ['ignore', 'pipe', 'inherit'] })
      await new Promise<void>(done => child.stdout!.once('data', () => done()))
      // Let it write for a while (a different time each round), then kill it as a crash would.
      while (!existsSync(file)) await new Promise(done => setTimeout(done, 2))
      await new Promise(done => setTimeout(done, 40 + round * 37))
      const exited = new Promise(done => child.once('exit', done))
      child.kill('SIGKILL')
      await exited

      expect(existsSync(file)).toBe(true)
      const text = readFileSync(file, 'utf-8')
      // A whole JSON document, that the app reads (it refuses a torn one, THR-01-11).
      expect(() => JSON.parse(text)).not.toThrow()
      const index = readThreadsIndex(root, project.slug)
      expect(index.version).toBe(1)
      expect(index.threads.length).toBeGreaterThanOrEqual(previous)
      expect(index.threads.map(th => th.id)).toEqual(index.threads.map((_, i) => `thr_${i}`))
      previous = index.threads.length
      leftovers += readdirSync(dirname(file)).filter(name => name.endsWith('.tmp')).length
    }
    expect(previous).toBeGreaterThan(0)
    console.log(`[THR-01-16] ${previous} threads written, ${leftovers} temp files left by kills`)
  }, 60_000)
})
