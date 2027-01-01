/**
 * Commands of a chat in the cloud on a real computer (CLI-7), in the real sandbox of this system; where it has none, only what holds without one is tried. What the
 * person is asked, and the rules, are in `bridge`'s tests (`apps/platform-api/test/integration/computers.integration.ts`).
 */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { detectSandboxBackend } from '@nexgile/shared/sandbox'
import { commandEnv, LocalCommands, toolFolders } from '../commands'
import type { SharedFolder } from '../files'

const homes: string[] = []
const open: LocalCommands[] = []
afterEach(async () => { await Promise.all(open.splice(0).map((one) => one.close())) })
afterAll(() => { for (const home of homes) rmSync(home, { recursive: true, force: true }) })

function computer() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'commands-')))
  homes.push(home)
  for (const one of ['Numbers', 'Papers', 'Private', '.ssh']) mkdirSync(join(home, one))
  writeFileSync(join(home, 'Numbers', 'budget.csv'), 'rent,1200\n')
  writeFileSync(join(home, 'Papers', 'letter.txt'), 'Dear all\n')
  writeFileSync(join(home, 'Private', 'diary.txt'), 'nobody reads this\n')
  writeFileSync(join(home, '.ssh', 'id'), 'the key\n')
  const folder = (name: string, write: boolean): SharedFolder => ({ path: join(home, name), real: join(home, name), write }) as SharedFolder
  const [numbers, papers] = [folder('Numbers', true), folder('Papers', false)]
  const commands = new LocalCommands({ folders: [numbers, papers], home, log: () => {} })
  open.push(commands)
  const run = (command: string, { at = numbers, seconds = 20, signal = new AbortController().signal } = {}) => commands.run(command, { real: at.real, folder: at }, seconds, signal)
  return { home, numbers, papers, commands, run }
}

const sandboxed = (await detectSandboxBackend()).kind === null ? describe.skip : describe

sandboxed('a command in the sandbox of the computer', () => {
  test('it reads and writes in a folder that may be written, and says so', async () => {
    const { home, commands, run } = computer()
    expect(await commands.isSandboxed()).toBe(true)
    const said = await run('cat budget.csv && echo sum,1200 >> budget.csv && ls')
    expect(said).toMatchObject({ did: 'run', exitCode: 0, isSandboxed: true, isTimedOut: false, output: 'rent,1200\nbudget.csv\n' })
    expect(readFileSync(join(home, 'Numbers/budget.csv'), 'utf8')).toBe('rent,1200\nsum,1200\n')
  })

  test('a folder for reading stays as it is, also from the other folder', async () => {
    const { home, papers, run } = computer()
    expect(await run('cat letter.txt; echo x > letter.txt; echo y > new.txt', { at: papers })).toMatchObject({ exitCode: 1, output: expect.stringMatching(/^Dear all\n/) })
    expect((await run('echo z >> ../Papers/letter.txt; rm ../Papers/letter.txt')).exitCode).not.toBe(0)
    expect([readFileSync(join(home, 'Papers/letter.txt'), 'utf8'), existsSync(join(home, 'Papers/new.txt'))]).toEqual(['Dear all\n', false])
  })

  test('nothing else of the home folder is there: not by its path, not through a link, not by a search', async () => {
    const { home, run } = computer()
    symlinkSync(join(home, 'Private'), join(home, 'Numbers', 'shortcut'))
    const said = await run(`cat ../Private/diary.txt; cat shortcut/diary.txt; cat '${home}/.ssh/id'; ls -a ..; find '${home}' -name '*.txt'; ls ../Papers; echo end`)
    // on Linux the home folder is there with the picked folders alone; on macOS it cannot be opened, so that a search in it ends at once
    expect(said.output).toContain('letter.txt\nend\n')
    for (const never of ['nobody reads this', 'the key', 'diary.txt\n' + home]) expect(said.output).not.toContain(never)
    expect(said.output.split('\n').filter((line) => line === 'Private' || line === '.ssh')).toEqual([])
  })

  test('keys that a link leads into a picked folder are not there', async () => {
    const { home, run } = computer()
    mkdirSync(join(home, 'Numbers', 'dotfiles', 'ssh'), { recursive: true })
    writeFileSync(join(home, 'Numbers', 'dotfiles', 'ssh', 'id'), 'the key\n')
    writeFileSync(join(home, 'Numbers', 'dotfiles', 'vimrc'), 'set number\n')
    rmSync(join(home, '.ssh'), { recursive: true })
    for (const target of [join(home, 'Numbers', 'dotfiles', 'ssh'), 'Numbers/dotfiles/ssh']) {
      symlinkSync(target, join(home, '.ssh'))
      const said = await run(`cat dotfiles/ssh/id; cat '${home}/.ssh/id'; echo x > dotfiles/ssh/new; cat dotfiles/vimrc`)
      expect([target, said.output.includes('the key'), said.output.includes('set number\n'), existsSync(join(home, 'Numbers', 'dotfiles', 'ssh', 'new'))]).toEqual([target, false, true, false])
      rmSync(join(home, '.ssh'))
    }
  })

  test('what takes too long is ended with all that it started', async () => {
    const { home, run } = computer()
    const said = await run("(while true; do date >> ticks; sleep 0.05; done) & echo begun; sleep 30", { seconds: 0.5 })
    expect(said).toMatchObject({ exitCode: null, isTimedOut: true, output: 'begun\n' })
    const ticks = () => readFileSync(join(home, 'Numbers/ticks'), 'utf8').length
    const [after] = [ticks(), await Bun.sleep(300)]
    expect(ticks()).toBe(after)
  })

  test('Stop ends it, and what it left in the background ends with it too', async () => {
    const { home, run } = computer()
    const stop = new AbortController()
    const begun = Date.now()
    const running = run('echo > started; sleep 30', { signal: stop.signal })
    while (!existsSync(join(home, 'Numbers/started')) && Date.now() - begun < 5_000) await Bun.sleep(10)
    stop.abort(new Error('stopped by the person'))
    await expect(running).rejects.toThrow('stopped by the person')
    expect(Date.now() - begun).toBeLessThan(6_000)
    expect((await run('sleep 30 & echo done')).output).toBe('done\n')
  })

  test('a long output keeps its beginning and its end', async () => {
    const { run } = computer()
    const said = await run('echo first; seq 1 100000; echo last')
    expect(said).toMatchObject({ exitCode: 0, isCut: true })
    expect([said.output.startsWith('first\n1\n2\n'), said.output.endsWith('100000\nlast\n'), said.output.length < 200_000]).toEqual([true, true, true])
  })
})

test('a command gets what a program needs to start, and no key of the app', () => {
  const env = commandEnv({ PATH: '/bin', HOME: '/home/me', LC_TIME: 'de_DE', MODEL_API_KEY: 'k', AWS_SECRET_ACCESS_KEY: 's', NODE_OPTIONS: '--require x', LD_PRELOAD: 'x.so', LANG: 'de_DE.UTF-8' })
  expect(env).toEqual({ PATH: '/bin', HOME: '/home/me', LC_TIME: 'de_DE', LANG: 'de_DE.UTF-8', TERM: 'dumb', NO_COLOR: '1' })
})

test.skipIf(process.platform === 'win32')('programs of the person in the home folder can be seen, their own things beside them cannot', () => {
  const { home } = computer()
  for (const one of ['.nvm/v24/bin', '.local/bin', 'bin']) mkdirSync(join(home, one), { recursive: true })
  const path = [join(home, '.nvm/v24/bin'), join(home, '.local/bin'), join(home, 'bin'), join(home, 'not-there/bin'), home, '/usr/bin'].join(delimiter)
  expect(toolFolders(path, home)).toEqual([join(home, '.nvm/v24'), join(home, '.local/bin'), join(home, 'bin')])
})
