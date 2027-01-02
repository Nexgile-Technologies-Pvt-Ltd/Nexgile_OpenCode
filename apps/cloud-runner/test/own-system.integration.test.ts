/**
 * MCH-11 (#2336): the real runner as it works on a company's Windows or Mac, without a container, with the made-up GitHub, platform and model of the other suites. A thread
 * builds and tests a project that only this system can build, and opens its pull request: on Windows one of .NET Framework, on macOS an app for iOS. Its commands
 * reach PowerShell, the old command line and zsh; paths, line endings and the agent's instructions are those of the system.
 *
 * On Linux the same story runs with a shell script, so that whoever changes it sees that it goes. `.github/workflows/machine-systems.yml` runs it on the two others.
 * Started in the simulator of Xcode only with `NEXGILE_TEST_SIMULATOR=1`, which takes minutes. The program that starts such a runner: apps/own-machine/scripts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout } from 'bun:test'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ThreadRecord } from '@nexgile/shared/threads'
import { OWN_SYSTEM_ENV } from '@nexgile/shared/sandbox/own-system'
import { doesWhatIsWritten } from '../src/__tests__/helpers/does-what-is-written.ts'
import { storySteps } from '../src/__tests__/helpers/story.ts'
import { oneRunnerSkip, REPO, ThreadMachinesWorld } from '../src/__tests__/helpers/thread-machines-world.ts'

const SYSTEM = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'
const isWindows = SYSTEM === 'windows'
const PROJECT = join(import.meta.dir, 'fixtures/own-system', SYSTEM)
/** As the agent's shell reads a path. */
const inShell = (path: string) => path.replaceAll('\\', '/')
/** How each system builds and tests its project, what it says then, and the file that the pull request has with every byte. */
const BUILD = {
  windows: { command: 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File build.ps1', says: '2 tests passed on Win32NT', file: 'Basket.cs' },
  macos: { command: 'zsh build.zsh', says: '2 tests passed', file: 'Basket.swift' },
  linux: { command: 'sh build.sh', says: '2 tests passed', file: 'basket.sh' },
}[SYSTEM]
/** What programs of Windows do not start without, and the folders in which they look for others. */
const OF_WINDOWS = Object.fromEntries(
  ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramW6432', 'CommonProgramFiles', 'NUMBER_OF_PROCESSORS', 'PROCESSOR_ARCHITECTURE', 'OS', 'CLAUDE_CODE_GIT_BASH_PATH']
    .flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : [])),
)

if (oneRunnerSkip) console.log(`own-system.integration.test: skipped, ${oneRunnerSkip}`)
setDefaultTimeout(120_000)

describe.skipIf(!!oneRunnerSkip)(`a thread on ${SYSTEM}, without a container`, () => {
  let world: ThreadMachinesWorld
  let one: ThreadRecord
  const step = storySteps()
  let n = 0
  /** What its tools said since the last call. */
  const results = async () => (await world.messages(one.sessionId!)).filter((m) => m.toolName?.toLowerCase() === 'bash').map((m) => (m.toolResult ?? '').replaceAll('\r', ''))
  const tell = async (lines: string, ms = 60_000): Promise<string> => {
    const before = (await results()).length
    const words = `Done ${++n}.`
    await world.tell(one.id, `${lines}\nREPORT ${words}`)
    await world.until('Shop', (th) => th.lastReport?.report.summary === words && !th.running, `the report after: ${lines}`, ms)
    return (await results()).slice(before).join('\n').trim()
  }

  beforeAll(async () => {
    world = await ThreadMachinesWorld.start({ respond: doesWhatIsWritten, timeScale: 1, env: SYSTEM === 'linux' ? {} : { [OWN_SYSTEM_ENV]: SYSTEM, NEXGILE_SANDBOX_REQUIRED: '1', ...OF_WINDOWS } })
    await world.say('Please.\nSTART Shop :: REPORT Ready.')
    one = await world.until('Shop', (th) => th.lastReport?.report.summary === 'Ready.' && !th.running, 'the start')
  }, 180_000)
  afterAll(async () => { await world?.stop() })

  step('builds a project of this system, tests it, and opens its pull request with every byte as it was', async () => {
    const said = await tell(`RUN cp -R '${inShell(PROJECT)}/.' . && ${BUILD.command}`, 240_000)
    expect(said).toContain(BUILD.says)
    const proposed = await tell('PROPOSE Sell things :: true')
    expect(world.gh.state.pullsOf(REPO).map((p) => p.title), proposed).toEqual(['Sell things'])
    const sent = Bun.spawnSync(['git', '--git-dir', world.bare, 'show', `${one.branch}:${BUILD.file}`]).stdout
    expect(sent.equals(readFileSync(join(PROJECT, BUILD.file)))).toBe(true)
  }, 360_000)

  step('its commands reach the shells of the system', async () => {
    if (isWindows) {
      expect(await tell(`RUN powershell.exe -NoProfile -Command '$PSVersionTable.PSVersion.Major; (Get-Location).Path'`)).toMatch(/^5\n[A-Z]:\\/)
      // a program that expects the old command line, as the agent's instructions say how to start it
      expect(await tell(`RUN cmd.exe //d //c '.\\total.cmd 3'`)).toBe('The total of 3 pieces is 13.5')
    } else if (SYSTEM === 'macos') {
      expect(await tell("RUN zsh -c 'echo $ZSH_VERSION; sw_vers -productName'")).toMatch(/^5\.\d.*\nmacOS$/)
    } else expect(await tell('RUN sh basket.sh 3')).toBe('135 cents')
  })

  step('a test of the project reaches the server that it started at localhost', async () => {
    const asks = "const s = require('http').createServer((_, r) => r.end('the shop is open')).listen(0, '127.0.0.1', async () => { console.log(await (await fetch('http://127.0.0.1:' + s.address().port)).text()); s.close() })"
    expect(await tell(`RUN bun -e "${asks}"`)).toContain('the shop is open')
  })

  step('the agent is told where it works, and nothing of a container', () => {
    const asked = JSON.stringify(world.llm.requests.map((r) => r.body).filter((body) => JSON.stringify(body).includes('report_to_project')).at(-1))
    if (SYSTEM === 'linux') return
    expect(asked).toContain(isWindows ? 'Windows' : 'macOS')
    expect(asked).not.toContain('/data/workspace')
  })

  step('a path of more than 260 signs, one with a space, and two names that are the same to this disk', async () => {
    const deep = `${'a folder with a long name/'.repeat(12)}the file.txt`
    expect(deep.length).toBeGreaterThan(300)
    await tell(`PROPOSE Go deep :: mkdir -p '${deep.slice(0, deep.lastIndexOf('/'))}' && printf 'deep\\r\\n' > '${deep}'`)
    expect(world.atGitHub('ls-tree', '-r', '--name-only', one.branch!)).toContain(deep)
    expect(await world.olivia.invoke<string>('file:read', join(one.worktree!, ...deep.split('/')))).toBe('deep\r\n')
    const entries = await world.olivia.invoke<{ entries: Array<{ name: string }> }>('workbench:readDirectory', one.worktree)
    expect(entries.entries.map((e) => e.name)).toContain(BUILD.file)
    if (SYSTEM === 'linux') return
    expect(await tell(`RUN echo upper > Case.txt; echo lower > case.txt; cat Case.txt; ls | grep -ic '^case.txt$'; rm case.txt`)).toBe('lower\n1')
  })

  step('its terminal opens in the folder of the thread', async () => {
    const terminal = await world.olivia.invoke<{ running: boolean }>('terminal:open', one.sessionId, { cwd: one.worktree, cols: 80, rows: 24 })
    expect(terminal.running).toBe(true)
    const typed = () => world.olivia.events.filter((e) => e.channel === 'terminal:data' && e.args?.[0] === one.sessionId).map((e) => String(e.args?.[1])).join('')
    await world.olivia.invoke('terminal:write', one.sessionId, `echo "$((40 + 2)) $(ls ${BUILD.file})"\r`)
    await world.until('Shop', () => typed().includes(`42 ${BUILD.file}`), 'the answer of its terminal')
  })

  step('what a command may write ends at the workspace', async () => {
    // in a container the sandbox of Linux does it (its own suites), and Windows has none for its own programs
    if (SYSTEM !== 'macos') return
    const outside = `/private/tmp/outside-${process.pid}`
    try {
      expect(await tell(`RUN echo x > '${outside}' && echo written`)).toMatch(/not permitted/i)
      expect(existsSync(outside)).toBe(false)
    } finally {
      rmSync(outside, { force: true })
    }
  })

  step('killed and started again, the thread goes on with its files', async () => {
    await world.stopHome('SIGKILL')
    await world.openHome()
    expect(await tell(`RUN ls ${BUILD.file} && git status --short | wc -l | tr -d ' '`)).toBe(`${BUILD.file}\n0`)
    expect(world.gh.state.pullsOf(REPO).length).toBe(1)
  }, 180_000)

  step('Command Prompt finds a program of the folder by its name alone, as an npm script may call it', async () => {
    const said = await tell('RUN cmd.exe //d //c "total.cmd 3"')
    // where it stands, what lies there, and the variable that keeps it from looking there, for whoever reads this after it came back
    const why = said.startsWith('The total') ? '' : await tell('RUN cmd.exe //d //c "cd & dir /b & set NoDefault"; env | grep -i nodefault; command -v bash; bash --version | head -1')
    expect(said, why).toBe('The total of 3 pieces is 13.5')
  }, 120_000, SYSTEM !== 'windows')

  step('the app runs in the simulator', async () => {
    // each call waits for a minute and a half: a small Mac needs several minutes until a simulator runs
    let said = ''
    for (let i = 0; i < 10 && !said.includes('it ended with'); i++) said = await tell('RUN zsh simulator.zsh', 180_000)
    expect(said).toMatch(/the picture has \d+ bytes/)
    expect(Number(/the picture has (\d+) bytes/.exec(said)?.[1])).toBeGreaterThan(10_000)
  }, 1_000_000, SYSTEM !== 'macos' || process.env.NEXGILE_TEST_SIMULATOR !== '1')
})
