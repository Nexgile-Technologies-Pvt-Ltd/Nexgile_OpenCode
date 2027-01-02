/** A command of a job that hangs is ended and says what it waited for (scripts/ci/watched-run.ts). */
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ENDED_BY_US, LONGEST_LINE, shortLines, watchedRun } from '../ci/watched-run'

const folder = mkdtempSync(join(tmpdir(), 'watched-run-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

/** Runs this program, and keeps what would be shown. */
async function run(program: string, silentMs: number) {
  const file = join(folder, `${crypto.randomUUID()}.ts`)
  writeFileSync(file, program)
  let shown = ''
  const keep = (bytes: Uint8Array) => void (shown += new TextDecoder().decode(bytes))
  const began = performance.now()
  const ended = await watchedRun([process.execPath, file], { cwd: folder, silentMs, out: keep, errors: keep })
  return { ...ended, shown, ms: performance.now() - began }
}
const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('a long line', () => {
  /** What is shown of this text when it comes in pieces of so many bytes. */
  const shownOf = (text: string, piece: number): string => {
    const all: Uint8Array[] = []
    const { take, end } = shortLines((bytes) => void all.push(bytes.slice()))
    const bytes = new TextEncoder().encode(text)
    for (let at = 0; at < bytes.length; at += piece) take(bytes.subarray(at, at + piece))
    end()
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(all))
  }
  const long = (more: number) => 'x'.repeat(LONGEST_LINE + more)

  test.each([1, 7, 9_999, 10_000, 10_001, 1_000_000])('is shortened, and what stands around it is whole, in pieces of %d bytes', (piece) => {
    const left = (more: number) => `${long(0)} … (${more} more bytes in this line)`
    expect(shownOf(`one\n${long(0)}\n${long(1)}\n\n${long(50_000)}\ntwo\n`, piece)).toBe(`one\n${long(0)}\n${left(1)}\n\n${left(50_000)}\ntwo\n`)
    // the last one has no end
    expect(shownOf(`${long(3)}\n${long(2)}`, piece)).toBe(`${left(3)}\n${left(2)}`)
  })

  test('keeps a letter of several bytes whole', () => {
    for (const piece of [1, 2, 3, 5, 100_000]) for (const before of [0, 1, 2, 3]) {
      const shown = shownOf(`${'x'.repeat(LONGEST_LINE - before)}${'😀'.repeat(9)}\n`, piece)
      const kept = Math.ceil(before / 4)
      expect(shown).toBe(`${'x'.repeat(LONGEST_LINE - before)}${'😀'.repeat(kept)} … (${(9 - kept) * 4} more bytes in this line)\n`)
    }
  })

  test('is kept whole for who reads the output afterwards', async () => {
    const { output, shown } = await run("console.log('(fail) ' + 'x'.repeat(1_000_000)); console.log('behind')", 60_000)
    expect([output.length, shown.length < LONGEST_LINE + 100, shown.endsWith('bytes in this line)\nbehind\n')]).toEqual([1_000_016, true, true])
  }, 60_000)
})

describe('a command', () => {
  test('that ends by itself keeps its code and both of its outputs', async () => {
    const { code, output, shown } = await run("console.log('one'); console.error('two'); process.exitCode = 3", 60_000)
    expect([code, output]).toEqual([3, 'two\n\none\n'])
    expect([shown.includes('one'), shown.includes('two')]).toEqual([true, true])
  }, 60_000)

  test('that goes on speaking is not ended, however long it takes', async () => {
    const { code, output } = await run("for (let at = 0; at < 20; at++) { console.log(at); await Bun.sleep(300) }", 3_000)
    expect([code, output.trim().split('\n').at(-1)]).toEqual([0, '19'])
  }, 60_000)

  test('that leaves a program behind which holds its output is over when it ends itself', async () => {
    const { code, output, ms } = await run(`
      const child = Bun.spawn([process.execPath, '-e', 'setTimeout(() => {}, 30_000)'], { stdio: ['ignore', 'inherit', 'inherit'] })
      child.unref()
      console.log(child.pid)
      process.exit(0)`, 60_000)
    process.kill(Number(output.trim()), 'SIGKILL')
    expect([code, ms < 20_000]).toEqual([0, true])
  }, 60_000)

  test('that is silent is ended with all that it started, also where that holds its output, and what it said before is kept', async () => {
    const pids = join(folder, 'pids')
    const { code, output, shown, ms } = await run(`
      import { appendFileSync } from 'node:fs'
      console.log('(fail) before it hung')
      process.on('SIGTERM', () => {})
      const deeper = 'process.on("SIGTERM", () => {}); require("node:fs").appendFileSync(' + JSON.stringify(${JSON.stringify(pids)}) + ', process.pid + " "); setInterval(() => {}, 1000)'
      const inner = 'Bun.spawn([process.execPath, "-e", ' + JSON.stringify(deeper) + '], { stdio: ["ignore", "inherit", "inherit"] }); setInterval(() => {}, 1000)'
      const child = Bun.spawn([process.execPath, '-e', inner], { stdio: ['ignore', 'inherit', 'inherit'] })
      appendFileSync(${JSON.stringify(pids)}, process.pid + ' ' + child.pid + ' ')
      await new Promise(() => setInterval(() => {}, 1000))`, 4_000)
    expect([code, output]).toEqual([ENDED_BY_US, '\n(fail) before it hung\n'])
    expect(shown).toContain('Nothing was said for 4 seconds, so this command is ended:')
    const all = readFileSync(pids, 'utf8').trim().split(' ').map(Number)
    expect(all).toHaveLength(3)
    for (const pid of all.slice(1)) expect(shown).toContain(`  ${pid} `)
    expect(ms).toBeLessThan(40_000)
    for (let tries = 0; tries < 50 && all.some(isRunning); tries++) await Bun.sleep(100)
    expect(all.filter(isRunning)).toEqual([])
  }, 60_000)
})
