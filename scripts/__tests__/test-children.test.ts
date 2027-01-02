/** The end of a very short program on a Mac (scripts/test-children.ts). */
import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'

/**
 * A program that starts children. `early`: as on a Mac, the end of a child comes while it is started, and the start lets the ticks run that were put off.
 * Bun looks at `Bun.spawn` and `process.nextTick` each time, so both can be made that way here.
 */
const program = (early: boolean, repaired: boolean, what: string) => `
import { ChildProcess, execFile, spawn } from 'node:child_process'
import { tellEndsAfterStarts } from ${JSON.stringify(join(import.meta.dir, '../test-children.ts'))}
if (${early}) {
  const [start, tick] = [Bun.spawn, process.nextTick]
  let isStarting = false
  process.nextTick = (does, ...with_) => (isStarting ? void does(...with_) : tick(does, ...with_))
  Bun.spawn = (options) => {
    let end
    const child = start({ ...options, onExit: (...told) => { end?.(...told) } })
    const { exitCode } = Bun.spawnSync(options.cmd)
    isStarting = true
    try { options.onExit(child, exitCode, null, undefined) } finally { isStarting = false }
    return child
  }
}
if (${repaired}) tellEndsAfterStarts()
const ends = (child) => new Promise((done) => {
  let text = ''
  child.stdout?.on('data', (data) => { text += data })
  child.on('close', (code) => done([code, text]))
})
${what}
`
const ran = async (code: string) => {
  const child = Bun.spawn([process.execPath, '--config=/dev/null', '-e', code], { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', timeout: 8_000 })
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  return { code: await child.exited, out: out.trim(), err: err.trim() }
}

const ONE = `
const found = await Promise.race([ends(spawn('sh', ['-c', 'echo one; exit 3'], { stdio: ['ignore', 'pipe', 'pipe'] })), Bun.sleep(1_500).then(() => 'nobody heard of it')])
console.log(JSON.stringify(found))
process.exit(0)`

describe.skipIf(process.platform === 'win32')('the end of a program', () => {
  test('that is told while it is started is heard by nobody; put off, it comes with all that the program wrote', async () => {
    expect(await ran(program(true, false, ONE))).toEqual({ code: 0, out: '"nobody heard of it"', err: '' })
    expect(await ran(program(true, true, ONE))).toEqual({ code: 0, out: '[3,"one\\n"]', err: '' })
  }, 30_000)

  test('comes as ever where nothing tells it early, also for a program that is not there, and nothing stays changed', async () => {
    const all = await ran(program(false, true, `
const tick = process.nextTick
const order = []
const child = spawn('sh', ['-c', 'echo one'])
for (const name of ['spawn', 'exit', 'close']) child.on(name, () => order.push(name))
process.nextTick(() => order.push('a tick of the page'))
const first = await ends(child)
const missing = await new Promise((done) => spawn('/nowhere/at-all').on('error', ({ code }) => done(code)))
let thrown = ''
try { spawn('sh', [], { cwd: 5 }) } catch (error) { thrown = error.code }
const files = await new Promise((done) => execFile('sh', ['-c', 'echo two; exit 4'], (error, text) => done([error.code, text])))
const many = await Promise.all(Array.from({ length: 100 }, () => ends(spawn('true'))))
console.log(JSON.stringify({ first, order, missing, thrown, files, many: many.filter(([code]) => code === 0).length, isSame: process.nextTick === tick }))
process.exit(0)`))
    expect({ ...all, out: JSON.parse(all.out || 'null') }).toEqual({
      code: 0, err: '',
      out: { first: [0, 'one\n'], order: ['spawn', 'a tick of the page', 'exit', 'close'], missing: 'ENOENT', thrown: 'ERR_INVALID_ARG_TYPE', files: [4, 'two\n'], many: 100, isSame: true },
    })
  }, 30_000)
})
