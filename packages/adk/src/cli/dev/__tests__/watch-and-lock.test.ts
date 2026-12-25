import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { runToEnd, startChild } from '../child.ts'
import { hold } from '../lock.ts'
import { watchFolder } from '../watch.ts'

let folder: string
beforeAll(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'dev watch ')))
})
afterAll(() => rmSync(folder, { recursive: true, force: true }))
const windows = process.platform === 'win32'

describe('the watch', () => {
  test('tells of each way in which a file is saved, once, and of nothing that is no part of the package', async () => {
    const root = join(folder, 'pkg')
    mkdirSync(join(root, 'agents'), { recursive: true })
    mkdirSync(join(root, '.nexgile'))
    mkdirSync(join(root, 'node_modules/kit'), { recursive: true })
    writeFileSync(join(root, 'agents/a.yaml'), '1')
    const settings = join(root, '.nexgile-dev.yaml')
    const watching = watchFolder(root, [settings], new AbortController().signal)
    let seen = 0
    const next = () => watching.next().then(() => void seen++)
    const steps: Array<[string, () => void]> = [
      ['the same length', () => writeFileSync(join(root, 'agents/a.yaml'), '2')],
      ['a file beside it takes its name, as many editors do', () => (writeFileSync(join(root, 'agents/.a.swp'), '3'), renameSync(join(root, 'agents/.a.swp'), join(root, 'agents/a.yaml')))],
      ['a new folder with a file', () => (mkdirSync(join(root, 'workflows')), writeFileSync(join(root, 'workflows/w.yaml'), '4'))],
      ['a file in the new folder', () => writeFileSync(join(root, 'workflows/w.yaml'), '55')],
      ['a file is deleted', () => rmSync(join(root, 'agents/a.yaml'))],
      ['the settings of dev are new', () => writeFileSync(settings, 'timeZone: UTC\n')],
    ]
    for (const [at, [, step]] of steps.entries()) {
      const told = next()
      step()
      await told
      expect(seen).toBe(at + 1)
    }
    // a change before somebody asks is not lost
    writeFileSync(join(root, 'workflows/w.yaml'), '666')
    await next()
    const none = next()
    writeFileSync(join(root, '.nexgile/runtime.log'), 'x')
    writeFileSync(join(root, '.hidden'), 'x')
    writeFileSync(join(root, 'node_modules/kit/index.js'), 'x')
    await new Promise((done) => setTimeout(done, 150))
    expect(seen).toBe(steps.length + 1)
    watching.close()
    await none
  }, 20_000)

  test('sees each file of a project with more files than a package may have', async () => {
    const root = join(folder, 'large')
    // two folders, each with more: whichever the system names first, the other one comes after them
    for (const part of ['made', 'src']) {
      mkdirSync(join(root, part), { recursive: true })
      for (let n = 0; n < 2_100; n++) writeFileSync(join(root, part, `${n}.ts`), '1')
    }
    const watching = watchFolder(root, [], new AbortController().signal)
    for (const part of ['made', 'src']) {
      const told = watching.next()
      writeFileSync(join(root, part, '7.ts'), '22')
      expect(await Promise.race([told.then(() => 'told'), Bun.sleep(3_000).then(() => `nothing about ${part}`)])).toBe('told')
    }
    watching.close()
  }, 60_000)

  test('waits until a file that is written in pieces is whole', async () => {
    const root = join(folder, 'slow')
    mkdirSync(root)
    const watching = watchFolder(root, [], new AbortController().signal)
    let written = 0
    const told = watching.next().then(() => written)
    for (; written < 10; written++) {
      writeFileSync(join(root, 'a.yaml'), 'x'.repeat(written + 1))
      await new Promise((done) => setTimeout(done, 5))
    }
    expect(await told).toBe(10)
    watching.close()
  })

  test('ends with its signal', async () => {
    const stop = new AbortController()
    const watching = watchFolder(folder, [], stop.signal)
    const told = watching.next()
    stop.abort()
    await told
    await watching.next()
    watching.close()
  })
})

describe('the lock', () => {
  test('one program has it, and the next one gets it when the first is gone, also when it was killed', async () => {
    const id = randomBytes(6).toString('hex')
    const first = await hold(id, windows)
    expect(first).toBeFunction()
    expect(await hold(id, windows)).toBeNull()
    first!()
    const again = await hold(id, windows)
    expect(again).toBeFunction()
    again!()

    const script = join(folder, 'holds.ts')
    writeFileSync(script, `import { hold } from ${JSON.stringify(resolve(import.meta.dir, '../lock.ts'))}\nconsole.log((await hold(process.argv[2]!, ${windows})) ? 'has it' : 'has it not')\nsetInterval(() => {}, 1000)\n`)
    const child = Bun.spawn(['bun', script, id], { stdout: 'pipe' })
    const { value } = await child.stdout.getReader().read()
    expect(new TextDecoder().decode(value)).toBe('has it\n')
    expect(await hold(id, windows)).toBeNull()
    child.kill('SIGKILL')
    await child.exited
    const last = await hold(id, windows)
    expect(last).toBeFunction()
    last!()
  }, 20_000)
})

describe('a program that dev starts', () => {
  const log = () => join(folder, `${randomBytes(4).toString('hex')}.log`)

  test('ends when its input ends, and by force when it does not listen', async () => {
    const file = log()
    const good = startChild('bun', ['-e', "process.stdin.on('end', () => { console.log('bye'); process.exit(3) }).resume()"], { env: process.env, log: file })
    await good.stop(10_000)
    expect(await good.ended).toBe(3)
    expect(await Bun.file(file).text()).toBe('bye\n')

    const deaf = startChild('bun', ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { env: process.env, log: file })
    expect(deaf.hasEnded()).toBe(false)
    await deaf.stop(200)
    expect(await deaf.ended).toBe(null)
    // a second time is no error
    await deaf.stop(10)
  }, 20_000)

  test('one that is not there', async () => {
    const child = startChild('no-such-program', [], { env: process.env, log: log() })
    expect(await child.ended).toBe(null)
    await child.stop(10)
    expect(await runToEnd('no-such-program', [], process.env)).toMatchObject({ exit: null, isMissing: true })
    expect(existsSync('no-such-program')).toBe(false)
  })
})
