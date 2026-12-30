/** One program for many questions: who gets which answer, and what is heard when it says no, falls or is silent. */
import { describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { oneProgram } from '../one-program.ts'

/** Answers with its number and what was asked, says no to `no`, falls at `fall`, is silent at `silent`, and says other things between its answers. */
const PROGRAM = `
  for await (const line of require('node:readline').createInterface({ input: process.stdin })) {
    const { id, args } = JSON.parse(line)
    if (args[0] === 'silent') continue
    if (args[0] === 'fall') { console.error('out of breath'); process.exit(3) }
    console.log('a word of its own')
    setTimeout(() => console.log(JSON.stringify({ id, code: args[0] === 'no' ? 2 : 0, out: process.pid + ' ' + args.join(' '), err: 'not this one' })), args[0] === 'slow' ? 100 : 0)
  }`
const program = (waitsMs?: number) => oneProgram(process.execPath, ['-e', PROGRAM], {}, waitsMs)
const pidOf = (said: string): string => said.split(' ')[0]!

describe('one program that stays', () => {
  test('each question gets its own answer, also when they overtake one another, all from one start', async () => {
    const ask = program()
    const said = await Promise.all([ask(['slow', 'a b']), ask(['quick', 'ü\n{"id":1}'])])
    expect(said.map((one) => one.replace(/^\d+ /, ''))).toEqual(['slow a b', 'quick ü\n{"id":1}'])
    expect(new Set([...said, await ask(['later'])].map(pidOf)).size).toBe(1)
  })
  test('a no is an error with its code and its words, and the program stays', async () => {
    const ask = program()
    const before = pidOf(await ask(['one']))
    await expect(ask(['no', 'studio.enabled'])).rejects.toThrow('no studio.enabled: exit code 2\nnot this one')
    expect(pidOf(await ask(['two']))).toBe(before)
  })
  test('when it falls, everybody who waits hears it with its last words, and the next question starts another', async () => {
    const ask = program()
    const before = pidOf(await ask(['one']))
    const [waits, falls] = await Promise.allSettled([ask(['silent']), ask(['fall'])])
    expect(String((waits as PromiseRejectedResult).reason)).toContain('silent: the program ended (3)')
    expect(String((falls as PromiseRejectedResult).reason)).toContain('out of breath')
    expect(pidOf(await ask(['two']))).not.toBe(before)
  })
  test('a program that is not there, and one that is silent', async () => {
    await expect(oneProgram('/not/there', [], {})(['one'])).rejects.toThrow('ENOENT')
    const ask = program(200)
    await expect(ask(['silent'])).rejects.toThrow('silent: no answer within 200 ms')
    expect(await ask(['two'])).toContain('two')
  })
  test('it holds back no Node process that is done, and ends with it', () => {
    const own = fileURLToPath(new URL('../one-program.ts', import.meta.url))
    const { stdout, status } = spawnSync('node', ['--input-type=module', '-e', `
      const { oneProgram } = await import(${JSON.stringify(own)})
      console.log(await oneProgram(${JSON.stringify(process.execPath)}, ['-e', ${JSON.stringify(PROGRAM)}], {})(['one']))`], { encoding: 'utf8', timeout: 20_000 })
    expect(status).toBe(0)
    const pid = Number(pidOf(stdout))
    expect(pid).toBeGreaterThan(0)
    for (let tries = 0; tries < 50; tries += 1) {
      try {
        process.kill(pid, 0)
      } catch {
        return
      }
      Bun.sleepSync(100)
    }
    throw new Error('the program is still there')
  })
})
