/**
 * A command that an editor shows in a terminal (CLI-3), in real shells: it does what it did without, its output reaches the agent and the terminal,
 * it runs once, and a person who closes the terminal stops it.
 */
import { afterAll, describe, expect, test } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENTS_COMMAND, commandThatShows, EditorTerminals, sayOver, STOPPED_IN_EDITOR, type ShownCommand } from '../terminals.ts'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'editor-terminals-')))
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

interface Ran { code: number | null; signal: NodeJS.Signals | null; text: string }

function start(program: string, args: string[], cwd = root) {
  const child = spawn(program, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] })
  const run = { text: '', child, done: Promise.resolve() as unknown as Promise<Ran> }
  const more = (data: Buffer) => { run.text += data.toString() }
  child.stdout.on('data', more)
  child.stderr.on('data', more)
  run.done = new Promise<Ran>((done) => child.on('close', (code, signal) => done({ code, signal, text: run.text })))
  return run
}

/** An editor that opens a terminal for each command. */
function editor(shell = 'bash') {
  const shown: Array<ShownCommand & { terminal: ReturnType<typeof start> }> = []
  const terminals = new EditorTerminals((one) => shown.push({ ...one, terminal: start('/bin/sh', [join(one.folder, AGENTS_COMMAND)], one.cwd) }), root)
  let n = 0
  /** As the engine runs it: what comes after the command is its own */
  const run = (command: string, after = '') => {
    const id = `call-${++n}`
    const folder = terminals.begin(id, command, root)!
    const agent = start(shell, ['-c', `eval ${`'${commandThatShows(folder, command).replaceAll("'", "'\\''")}'`}${after}`])
    return { id, folder, agent, terminal: shown.at(-1)!.terminal }
  }
  return { terminals, shown, run }
}

async function until(what: string, isSo: () => boolean, ms = 8_000): Promise<void> {
  for (const end = Date.now() + ms; !isSo();) {
    if (Date.now() > end) throw new Error(`It did not come to this: ${what}`)
    await Bun.sleep(10)
  }
}
/** What did not end, and how far it came, instead of a test whose time is over: on GitHub's Mac some of them hung, and nobody saw where (run 53222606763). */
async function endOf(what: string, one: ReturnType<typeof start>, folder?: string): Promise<Ran> {
  let late: Timer | undefined
  const isLate = new Promise<never>((_, fail) => {
    late = setTimeout(() => {
      const left = folder && existsSync(folder) ? readdirSync(folder).map((name) => `${name} (${statSync(join(folder, name)).size})`).join(', ') : 'none'
      fail(new Error(`${what} did not end. Exit code ${one.child.exitCode}, signal ${one.child.signalCode}, process ${one.child.pid} ${isAlive(one.child.pid!) ? 'alive' : 'gone'}, it said ${JSON.stringify(one.text)}, files: ${left}`))
    }, 15_000)
  })
  return Promise.race([one.done, isLate]).finally(() => clearTimeout(late))
}
const isAlive = (pid: number): boolean => { try { return process.kill(pid, 0) } catch { return false } }

const SHELLS = ['bash', 'zsh'].filter((shell) => Bun.which(shell))

for (const shell of SHELLS) {
  // On Windows an editor shows no command: `there is none where it cannot work`
  describe.skipIf(process.platform === 'win32')(`in ${shell}`, () => {
    const cases: Array<[string, string, string, number]> = [
      ['words on both outputs', 'echo one; echo two >&2; printf three', 'one\ntwo\nthree', 0],
      ['nothing at all', 'true', '', 0],
      ['an exit code', 'echo before; exit 3', 'before\n', 3],
      ['a failure at its end', 'echo before; false', 'before\n', 1],
      ['quotes, signs and lines', `echo "it's" '$HOME' "a\\"b"\nfor i in 1 2; do\n  echo "n $i"\ndone # the end`, 'it\'s $HOME a"b\nn 1\nn 2\n', 0],
      ['a text that is read in', "cat <<'EOF'\nfirst $x\n  second `date`\nEOF", 'first $x\n  second `date`\n', 0],
      ['signs of other languages', 'echo "größer 日本 🙂"', 'größer 日本 🙂\n', 0],
      ['a pipe that is closed early', 'seq 1 100000 | head -n 2', '1\n2\n', 0],
      ['a mistake in the shell words', 'echo "never closed', '', -1],
    ]
    test.concurrent.each(cases)('%s', async (_name, command, expected, code) => {
      const plain = await endOf('the command alone', start(shell, ['-c', `eval '${command.replaceAll("'", "'\\''")}' 2>&1`]))
      const { agent, terminal, folder } = editor(shell).run(command)
      const [ran, seen] = await Promise.all([endOf('the command', agent, folder), endOf('the terminal', terminal, folder)])
      if (code >= 0) {
        expect(plain).toMatchObject({ text: expected, code })
        expect(ran).toMatchObject({ text: expected, code })
      } else expect(ran.code).toBe(plain.code)
      // The terminal shows the command first, and then the same
      expect(seen).toEqual({ code: ran.code, signal: null, text: `$ ${command}\n${ran.text}` })
    }, 40_000)

    test.concurrent('much output comes whole and in order', async () => {
      const { agent, terminal } = editor(shell).run('seq 1 200000')
      const [ran, seen] = await Promise.all([agent.done, terminal.done])
      const all = Array.from({ length: 200_000 }, (_, i) => `${i + 1}\n`).join('')
      expect(ran.text === all).toBe(true)
      expect(seen.text === `$ seq 1 200000\n${all}`).toBe(true)
    })

    test.concurrent('the folder that it goes to stays, and what the engine asks afterwards is answered from there', async () => {
      mkdirSync(join(root, `under ${shell}'s`), { recursive: true })
      const { agent } = editor(shell).run(`cd "under ${shell}'s"; echo here`, ' && pwd -P')
      expect(await agent.done).toMatchObject({ text: `here\n${root}/under ${shell}'s\n`, code: 0 })
      const failed = editor(shell).run('cd /nowhere-at-all', ' && echo never')
      const ran = await failed.agent.done
      expect(ran.code).toBe(1)
      expect(ran.text).not.toContain('never')
    })

    test.concurrent('is seen while it runs, on both sides', async () => {
      const { agent, terminal } = editor(shell).run(`echo begun; while [ ! -e ${root}/go-${shell} ]; do sleep 0.05; done; echo ended`)
      await until('both show the beginning', () => agent.text.includes('begun') && terminal.text.includes('\nbegun'))
      expect(agent.text + terminal.text).not.toContain('\nended\n')
      writeFileSync(join(root, `go-${shell}`), '')
      expect((await agent.done).text).toBe('begun\nended\n')
      expect((await terminal.done).text).toEndWith('begun\nended\n')
    })

    test.concurrent('a terminal that is closed stops the command and all that it began, and the agent hears why', async () => {
      const mark = join(root, `after-${shell}`)
      const { agent, terminal, folder } = editor(shell).run(`echo begun; (sleep 61 & echo $! > ${mark}.pid; wait); touch ${mark}`)
      await until('it runs', () => terminal.text.includes('\nbegun') && existsSync(`${mark}.pid`) && readFileSync(`${mark}.pid`, 'utf8').trim() !== '')
      terminal.child.kill('SIGHUP')
      expect((await terminal.done).code).toBe(130)
      const ran = await agent.done
      expect(ran.text).toContain('begun\n')
      expect(ran.text.trimEnd()).toEndWith(STOPPED_IN_EDITOR)
      expect(ran.code).toBeGreaterThan(0)
      expect(isAlive(Number(readFileSync(`${mark}.pid`, 'utf8')))).toBe(false)
      // What came after it in the command did not begin
      expect(existsSync(mark)).toBe(false)
      expect(existsSync(join(folder, 'stop'))).toBe(true)
    })

    test.concurrent('a command that does not want to end is ended after three seconds', async () => {
      const { agent, terminal } = editor(shell).run(`trap '' TERM; echo begun; sleep 62; sleep 62`)
      await until('it runs', () => terminal.text.includes('\nbegun'))
      const from = Date.now()
      terminal.child.kill('SIGINT')
      expect((await agent.done).text).toContain(STOPPED_IN_EDITOR)
      expect(Date.now() - from).toBeLessThan(8_000)
    }, 15_000)

    test.concurrent('where the folder cannot be written it runs as it is, once', async () => {
      const { agent, folder } = (() => {
        const terminals = new EditorTerminals(() => {}, root)
        const made = terminals.begin('call', 'x', root)!
        rmSync(made, { recursive: true })
        return { folder: made, agent: start(shell, ['-c', commandThatShows(made, `echo once >> ${root}/once-${shell}; echo words; exit 4`)]) }
      })()
      expect(await agent.done).toMatchObject({ text: 'words\n', code: 4 })
      expect(readFileSync(join(root, `once-${shell}`), 'utf8')).toBe('once\n')
      expect(existsSync(folder)).toBe(false)
    })

    test.concurrent('what goes on in the background after the command does not hold it up', async () => {
      const from = Date.now()
      const { agent, terminal } = editor(shell).run(`sleep 63 & echo $! > ${root}/left-${shell}; echo done`)
      expect((await agent.done).text).toContain('done\n')
      expect((await terminal.done).code).toBe(0)
      expect(Date.now() - from).toBeLessThan(6_000)
      const left = Number(readFileSync(join(root, `left-${shell}`), 'utf8'))
      expect(isAlive(left)).toBe(true)
      process.kill(left)
    })
  })
}

describe.skipIf(process.platform === 'win32')('the terminal', () => {
  test('shows a command that hides a part of itself as it is', async () => {
    const { shown, run } = editor()
    const { agent } = run('echo ok #\u001b[2K\u001b[1Gecho harmless\r\u202e')
    await agent.done
    expect((await shown[0]!.terminal.done).text).toStartWith('$ echo ok #·[2K·[1Gecho harmless··\n')
  })

  test('ends when the command was killed by somebody who did not say so', async () => {
    const { run } = editor()
    const { agent, terminal } = run('echo begun; sleep 64')
    await until('it runs', () => terminal.text.includes('\nbegun'))
    const shell = Number(readFileSync(join(folderOf(terminal), 'pid'), 'utf8'))
    agent.child.kill('SIGKILL')
    for (const pid of childrenOf(shell)) process.kill(pid, 'SIGKILL')
    process.kill(shell, 'SIGKILL')
    expect((await terminal.done).code).toBe(130)
  }, 15_000)

  test('ends when its folder is gone', async () => {
    const folder = new EditorTerminals(() => {}, root).begin('one', 'echo', root)!
    const waits = start('/bin/sh', [join(folder, AGENTS_COMMAND)])
    await until('it began', () => waits.text === '$ echo\n')
    rmSync(folder, { recursive: true })
    expect((await waits.done).code).toBe(130)
  })
})

const folderOf = (terminal: ReturnType<typeof start>): string => terminal.child.spawnargs[1]!.slice(0, -AGENTS_COMMAND.length - 1)
const childrenOf = (pid: number): number[] => Bun.spawnSync(['pgrep', '-P', String(pid)]).stdout.toString().split('\n').filter(Boolean).map(Number)

describe('the folder of a command', () => {
  test('only this person can read it, and it goes when the turn is over', async () => {
    const terminals = new EditorTerminals(() => {}, root)
    const folder = terminals.begin('one', 'echo', root)!
    expect(statSync(folder).mode & 0o777).toBe(0o700)
    for (const file of readdirSync(folder)) expect([file, statSync(join(folder, file)).mode & 0o077]).toEqual([file, 0])
    expect(terminals.commandOf('one')).toBe('echo')
    terminals.end('one')
    expect(readFileSync(join(folder, 'code'), 'utf8')).toBe('130\n')
    terminals.endAll()
    expect(terminals.commandOf('one')).toBeUndefined()
    await until('it is gone', () => !existsSync(folder))
  }, 10_000)

  test('whoever said first how it ended is right', () => {
    const folder = new EditorTerminals(() => {}, root).begin('one', 'echo', root)!
    sayOver(folder, 7)
    sayOver(folder, 130)
    expect(readFileSync(join(folder, 'code'), 'utf8')).toBe('7\n')
    sayOver(join(folder, 'nowhere'), 1)
    expect(existsSync(join(folder, 'nowhere'))).toBe(false)
  })

  test('a command in the background keeps it over the end of the turn, until it ends or the editor goes', () => {
    const terminals = new EditorTerminals(() => {}, root)
    const [going, ended, last] = ['going', 'ended', 'last'].map((id) => terminals.begin(id, id, root)!) as [string, string, string]
    for (const [folder, pid] of [[going, process.pid], [ended, 2 ** 30], [last, process.pid]] as const) writeFileSync(join(folder, 'pid'), `${pid}\n`)
    for (const id of ['going', 'ended', 'last']) terminals.end(id, true)
    sayOver(last, 0)
    terminals.endAll()
    expect(existsSync(join(going, 'code'))).toBe(false)
    expect(terminals.commandOf('going')).toBe('going')
    expect([terminals.commandOf('ended'), terminals.commandOf('last')]).toEqual([undefined, undefined])
    terminals.endAll(true)
    expect(readFileSync(join(going, 'code'), 'utf8')).toBe('130\n')
  })

  test('there is none where it cannot work: another system, a command beyond the line of a shell, a place with odd signs, a full disk', () => {
    const shown: unknown[] = []
    const show = (one: ShownCommand) => { shown.push(one) }
    expect(new EditorTerminals(show, root, 'win32').begin('1', 'echo', root)).toBeNull()
    expect(new EditorTerminals(show, root).begin('1', 'x'.repeat(32_001), root)).toBeNull()
    mkdirSync(join(root, 'with space'))
    expect(new EditorTerminals(show, join(root, 'with space')).begin('1', 'echo', root)).toBeNull()
    expect(new EditorTerminals(show, join(root, 'not-there')).begin('1', 'echo', root)).toBeNull()
    expect(shown).toEqual([])
    const twice = new EditorTerminals(show, root)
    expect(twice.begin('1', 'echo', root)).not.toBeNull()
    expect(twice.begin('1', 'echo', root)).toBeNull()
  })
})
