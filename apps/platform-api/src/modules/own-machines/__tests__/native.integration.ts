/**
 * MCH-11 (#2336): a Windows or a Mac of an organisation, as its administrator and its people use it: the packed program is installed with one command and becomes a service,
 * it fetches the signed runner (the real one, scripts/runner-package.ts), a workspace starts as an account of its own, a person works in its terminal, the
 * program is killed, updated and removed, and then the computer is looked at: what is left?
 *
 * It changes the computer that it runs on. So it is skipped, with a printed reason, but where `NEXGILE_TEST_THIS_MACHINE=1` says that the computer is there for it and it
 * runs as an administrator (root on macOS): `.github/workflows/machine-systems.yml`. `dist/machine/` has the two files before (`bun scripts/build.ts`, `bun scripts/runner-package.ts`
 * in apps/own-machine). Killed at random moments: kills.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { compile, OUT } from '../../../../../own-machine/scripts/build.ts'
import { NODE_VERSION } from '../../../../../own-machine/scripts/runner-package.ts'
import { newReleaseKey, release } from '../../../../../own-machine/scripts/release.ts'
import { ACCOUNT } from '../../../../../own-machine/src/native/account.ts'
import { INSTALLED, logOf } from '../../../../../own-machine/src/native/service.ts'
import { foldersIn, PLACES, systemHere, type NativeSystem } from '../../../../../own-machine/src/native/system.ts'
import { HOPELESS } from '../../../../../own-machine/src/supervisor.ts'
import { VERSION } from '../../../../../own-machine/src/version.ts'
import { shortFolder, wordsOfRunners } from '../../../../../own-machine/test/folders.ts'
import type { RpcConn } from '../../../../../cloud-runner/src/__tests__/helpers/rpc-client.ts'
import type { Machine } from '@nexgile/platform-client'
import { removeFolder } from '@nexgile/shared/utils/remove-folder'
import { egressHostsOf, registerRunnerEgressHosts } from '../../runners/env.ts'
import { MACHINE_PLATFORM_URL } from '../wire/messages.ts'
import { machinesWorld, until, type MachinesWorld } from './machines-world.ts'
import { pageOf } from './page-of-a-person.ts'
import { ARCHITECTURE, notThisMachine } from './real-program.ts'

setDefaultTimeout(120_000)

const SYSTEM = systemHere() as NativeSystem
const isWindows = SYSTEM === 'windows'
const TARGET = `${SYSTEM}-${ARCHITECTURE}`
const PROGRAM = `nexgile-machine-${TARGET}`
const RUNNER = `nexgile-runner-${TARGET}.tar.gz`
const NEXT = '99.0.0'
const skip = (await notThisMachine()) ?? (existsSync(join(OUT, RUNNER)) ? null : `${RUNNER} is not in dist/machine`)
if (skip) console.warn(`[native] skipped: ${skip}`)

const SETTINGS = PLACES[systemHere()].settings
/** On a Windows with a second disk the workspaces lie there, as in a company whose C: is small. */
const OTHER = isWindows && existsSync('D:\\') ? 'D:\\Nexgile' : null
const FOLDER = OTHER ?? PLACES[systemHere()].folder
const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe.skipIf(skip !== null)(`the program on ${SYSTEM}`, () => {
  const { publicKey, privateKey } = newReleaseKey()
  const exe = isWindows ? '.exe' : ''
  let m: MachinesWorld
  let work = ''
  /** The program as it was downloaded, and after `pair` the installed one. */
  let program = ''
  let served = ''
  let machineId = ''
  let tick: ReturnType<typeof setInterval> | undefined
  let forgetHosts: (() => void) | undefined
  const A = () => m.ctx.orgA.id
  const admin = () => m.ctx.members.A.admin
  const { at } = { at: (path: string) => `/api/v1/orgs/${A()}${path}` }

  async function run(argv: string[], timeout = 110_000): Promise<{ code: number; text: string }> {
    const child = Bun.spawn(argv, { stdin: 'ignore', stdout: 'pipe', stderr: 'pipe', timeout, windowsHide: true })
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
    return { code, text: `${out}${err}`.replaceAll('\r', '') }
  }
  const nexgile = (...words: string[]) => run([program, ...words])
  const powershell = async (script: string) => (await run(['powershell.exe', '-NoProfile', '-Command', script])).text.trim()
  /** What the service said last, and the runners with their keepers, for a test that fails. */
  const log = logOf(SYSTEM, FOLDER)
  const said = () => [existsSync(log) ? readFileSync(log, 'utf8').split('\n').slice(-25).join('\n') : 'the service wrote nothing', ...[...wordsOfRunners(foldersIn(FOLDER).runners)].map(([name, words]) => `[native] ${name}\n${words}`)].join('\n')
  async function comes<T>(what: string, ms: number, ask: () => Promise<T | null | undefined | false> | T | null | undefined | false): Promise<T> {
    try {
      return (await until(async () => (await ask()) || (await Bun.sleep(250), null), ms, what)) as T
    } catch (err) {
      console.log(said())
      throw err
    }
  }
  const shown = (what: string, is: (machine: Machine) => boolean, ms = 60_000) => comes(what, ms, async () => {
    const now = await m.shown(machineId)
    return is(now) ? now : null
  })
  const row = async (id: string) => ((await m.w.t.admin`select * from workspaces where id = ${id}`) as Array<Record<string, any>>)[0]!
  /** Every process of the account: its number and its command. */
  async function ofTheAccount(): Promise<string[]> {
    if (!isWindows) return (await run(['/bin/ps', '-U', ACCOUNT.macos, '-o', 'pid=,command='])).text.split('\n').filter((l) => l.trim())
    return (await powershell(`Get-CimInstance Win32_Process | ForEach-Object { $o = Invoke-CimMethod -InputObject $_ -MethodName GetOwner; if ($o.User -eq '${ACCOUNT.windows}') { "$($_.ProcessId) $($_.CommandLine)" } }`)).split('\n').filter((l) => l.trim())
  }

  beforeAll(async () => {
    work = shortFolder('native-')
    served = join(work, 'served')
    mkdirSync(served)
    for (const name of [PROGRAM, RUNNER]) copyFileSync(join(OUT, name), join(served, name))
    program = join(work, `nexgile-machine${exe}`)
    copyFileSync(join(OUT, PROGRAM), program)
    await release({ dir: served, version: VERSION, privateKey, images: {} })
    m = await machinesWorld('native', { hasPages: true, runners: { startTimeoutSeconds: 300, stopGraceSeconds: 10, maxRunning: 100, maxRunningRunners: 100, maxWorkspaces: 100 } })
    // as main.ts does: a command of a workspace reaches the platform
    forgetHosts = registerRunnerEgressHosts('interactive', () => egressHostsOf(m.w.config.specsAgent.mcpUrl))
    m.w.clock.now = Date.now()
    tick = setInterval(() => void (m.w.clock.now = Date.now()), 50)
    Object.assign((m.copies[0]!.machines.releases as unknown as { o: { dir: string | null } }).o, { dir: served })
    mkdirSync(dirname(SETTINGS), { recursive: true })
    writeFileSync(SETTINGS, JSON.stringify({ server: m.network.url, ...(OTHER && { folder: OTHER }), name: 'hall-1', labels: ['build'], updates: { automatic: false, releaseKeys: [publicKey] } }))
  }, 180_000)

  afterAll(async () => {
    clearInterval(tick)
    forgetHosts?.()
    if (program && existsSync(FOLDER)) console.log((await nexgile('remove', '--yes')).text)
    rmSync(dirname(SETTINGS), { recursive: true, force: true })
    await m?.close()
    if (work) await removeFolder(work, 20_000)
  }, 180_000)

  test('without a yes nothing is installed, and the key still counts', async () => {
    const { key } = await m.key()
    // a folder with files of somebody else, all of which "remove" would take away
    const others = join(work, 'others')
    mkdirSync(others)
    writeFileSync(join(others, 'letter.txt'), 'mine')
    const refused = await nexgile('pair', key, '--yes', '--folder', others)
    expect([refused.code, refused.text]).toEqual([HOPELESS, expect.stringContaining('has other files in it')])
    expect(readdirSync(others)).toEqual(['letter.txt'])
    const asked = await nexgile('pair', key)
    expect([asked.code, asked.text]).toEqual([1, expect.stringContaining('without a container')])
    expect(asked.text).toContain('whom you trust')
    expect(existsSync(INSTALLED[SYSTEM].program)).toBe(false)
    expect((await run(isWindows ? ['net.exe', 'user', ACCOUNT.windows] : ['/usr/bin/id', ACCOUNT.macos])).code).not.toBe(0)

    const paired = await nexgile('pair', key, '--yes')
    expect([paired.code, paired.text]).toEqual([0, expect.stringContaining('✓ Connected outwards')])
    program = INSTALLED[SYSTEM].program
    machineId = (JSON.parse(readFileSync(join(FOLDER, 'machine.json'), 'utf8')) as { machineId: string }).machineId
  })

  test('the page shows what the machine is; it fetches the signed runner, tries it, and is ready', async () => {
    const now = await shown('it fetched its runner', (x) => x.isReady, 600_000)
    expect(now).toMatchObject({ name: 'hall-1', state: 'works', system: SYSTEM, isolation: 'none', trustedOnly: true, version: VERSION })
    expect(now.systemVersion).toMatch(isWindows ? /Windows/ : /^macOS \d/)
    console.log(`[native] ${JSON.stringify({ systemVersion: now.systemVersion, facts: now.facts })}`)
    const check = await nexgile('check')
    console.log(check.text)
    expect(check.text).toContain(`✓ The account "${ACCOUNT[SYSTEM]}" is there`)
    expect(check.text).toContain('✓ Nexgile answers')
    const status = await nexgile('status')
    expect([status.code, status.text]).toEqual([0, expect.stringContaining('✓ The programs of the workspaces are ready')])
  }, 620_000)

  describe('a workspace', () => {
    let id = ''
    let disk = ''
    let page: RpcConn
    let session = ''
    let n = 0
    const act = async (what: 'start' | 'stop') => expect((await m.copies[0]!.app.call(admin(), 'POST', at(`/workspaces/${id}/${what}`))).status).toBeLessThan(300)
    const becomes = (state: string, ms = 180_000) => comes(`it is ${state}`, ms, async () => {
      await m.copies[0]!.runners.reconciler!.reconcileOne(A(), id)
      const now = await row(id)
      if (now.state === 'failed' && state !== 'failed') throw new Error(`it failed: ${now.state_reason}`)
      return now.state === state
    })
    async function openPage(): Promise<void> {
      try {
        ;({ page, session } = await pageOf(m, admin(), id, join(disk, 'workspace')))
      } catch (err) {
        console.log(said())
        throw err
      }
    }
    /** What a command says in the terminal of a person, run by the Bash that the agent's commands have. */
    async function bash(script: string, ms = 60_000): Promise<string> {
      const name = `${++n}`
      const [file, done] = [join(disk, 'workspace', `${name}.sh`), join(disk, 'workspace', `${name}.done`)]
      writeFileSync(file, `{\n${script}\n} > ${name}.out 2>&1 < /dev/null\necho "exit $?" >> ${name}.out\nmv ${name}.out ${name}.done\n`)
      // a terminal there is Git's Bash, as on the other systems
      await page.invoke('terminal:write', session, `/bin/bash ${name}.sh\r`)
      await comes(`the terminal ran: ${script}`, ms, () => existsSync(done)).catch(async (err: unknown) => {
        console.log(`[native] the terminal shows: ${(await page.invoke<{ buffer: string }>('terminal:open', session, {}).catch(String) as { buffer: string }).buffer ?? 'nothing'}`)
        throw err
      })
      return readFileSync(done, 'utf8').replaceAll('\r', '').trim()
    }

    beforeAll(async () => {
      const [installation, repository, now] = [Bun.randomUUIDv7(), Bun.randomUUIDv7(), new Date()]
      await m.w.t.admin`
        insert into git_installations (id, org_id, provider, external_id, account_login, account_type, repository_selection, created_at, updated_at)
        values (${installation}, ${A()}, 'github', '4711', 'native', 'organization', 'selected', ${now}, ${now})`
      await m.w.t.admin`
        insert into repositories (id, org_id, installation_id, provider, external_id, full_name, default_branch, private, html_url, clone_url, synced_at)
        values (${repository}, ${A()}, ${installation}, 'github', '4712', 'native/app', 'main', true, 'https://github.com/native/app', 'https://github.com/native/app.git', ${now})`
      const made = await m.copies[0]!.app.call(admin(), 'POST', at('/workspaces'), { name: 'Shop', repositoryIds: [repository], system: SYSTEM })
      if (made.status !== 201) throw new Error(`create answered ${made.status} ${made.text}`)
      id = made.body.workspace.id
      disk = foldersIn(FOLDER).disk(id)
      await becomes('running', 300_000)
      await openPage()
    }, 320_000)

    test('runs as an account of its own, in the folder of its disk', async () => {
      const who = await bash('whoami; pwd; echo "$HOME"; git --version; node --version; gh --version | head -1; command -v gh')
      console.log(`[native] ${who}`)
      expect(who.split('\n')[0]).toEndWith(ACCOUNT[SYSTEM])
      expect(who).toMatch(/^git version /m)
      // the programs of the workspace, where the computer has its own of the same name; `gh` is ours, which signs in
      expect(who).toMatch(new RegExp(`^v${RegExp.escape(NODE_VERSION)}$`, 'm'))
      expect(who).toMatch(/\/helpers\/gh\nexit 0$/)
      expect((await ofTheAccount()).length).toBeGreaterThan(0)
    })

    test.skipIf(isWindows)("the Mac's own programs work in a workspace without a word about what is closed there, also in the shell of the agent's commands", async () => {
      const tried = await bash('git --version; make --version | head -1; python3 --version; nohup echo goes on')
      const shells = await Promise.all(['zsh', 'bash'].map((shell) => bash(`/bin/${shell} -lc 'command -v gh node nohup make' | tr '\\n' ' '`)))
      console.log(`[native] programs of the Mac: ${[tried, ...shells].join('\n')}`)
      // what each way says by itself, for whoever reads this after it came back
      console.log(`[native] ${await bash('for with in A=1 xcrun_nocache=1 xcrun_log=1; do echo "- $with"; env -u xcrun_nocache "$with" /usr/bin/git --version 2>&1 | head -5; done; echo "- nohup"; /usr/bin/nohup echo goes on; xcode-select -p; cat /etc/paths.d/*')}`)
      for (const words of shells) expect(words).toMatch(/^\S+\/helpers\/gh \S+\/bin\/node \S+\/helpers\/nohup \S+\/apple\/make /)
      expect(tried).not.toMatch(/xcrun|cache file|not permitted/i)
      expect(tried).toEndWith('goes on\nexit 0')
    })

    test('cannot read the files of the person whose computer it is, what this program keeps, or change the system', async () => {
      const inShell = (path: string) => `'${path.replaceAll('\\', '/')}'`
      const person = isWindows ? homedir() : `/Users/${process.env.SUDO_USER ?? 'runner'}`
      const secret = join(person, 'nexgile-secret.txt')
      writeFileSync(secret, 'the secret of a person')
      try {
        const kept = [secret, join(FOLDER, 'machine.json'), join(FOLDER, 'tls', 'runners-ca.key'), SETTINGS, logOf(SYSTEM, FOLDER), ...readdirSync(foldersIn(FOLDER).runners).map((name) => join(foldersIn(FOLDER).runners, name, 'start.json'))]
        console.log(`[native] the home folder is ${statSync(person).mode.toString(8)}`)
        for (const path of kept.slice(1)) expect([path, existsSync(path)]).toEqual([path, true])
        const tried = await bash(kept.map((path) => `cat ${inShell(path)} && echo "READ ${inShell(path)}"`).join('\n'))
        expect(tried).not.toContain('READ')
        expect(tried).not.toContain('the secret of a person')
        const system = isWindows ? ['C:/Windows/System32/nexgile.txt', 'C:/Program Files/nexgile.txt'] : ['/etc/nexgile.txt', '/usr/local/bin/nexgile.txt', '/Library/LaunchDaemons/nexgile.txt']
        const wrote = await bash(system.map((path) => `echo x > '${path}' && echo "WROTE ${path}"`).join('\n'))
        expect(wrote).not.toContain('WROTE')
        const names = await bash(`ls ${inShell(FOLDER)} && echo LISTED; ls ${inShell(foldersIn(FOLDER).disks)} && echo LISTED`)
        expect(names).not.toContain('LISTED')
      } finally {
        rmSync(secret, { force: true })
      }
    })

    test('has no key and no token in its environment', async () => {
      const { text } = { text: await bash('env') }
      expect(text).toMatch(/^NEXGILE_OWN_SYSTEM=/m)
      expect(text).not.toMatch(/PRIVATE KEY|ngr_|NEXGILE_EGRESS_BROWSE_SECRET|NEXGILE_RUNNER_CREDENTIAL_FILE/)
      expect(existsSync(foldersIn(FOLDER).given((JSON.parse(readFileSync(join(foldersIn(FOLDER).runners, readdirSync(foldersIn(FOLDER).runners)[0]!, 'start.json'), 'utf8')) as { runnerInstanceId: string }).runnerInstanceId))).toBe(false)
    })

    test('reaches the network through its gateway alone', async () => {
      const ask = (words: string) => `curl -sS -o /dev/null -m 15 -w '%{http_code}\\n' ${words} 2>>curl.said || echo "no way ($?)"`
      const answers = (await bash([ask('https://api.github.com/'), ask('https://example.com/'), ask("--noproxy '*' https://api.github.com/"), ask("--noproxy '*' --resolve example.com:443:1.1.1.1 https://example.com/"), ask("--noproxy '*' -4 http://1.1.1.1/")].join('\n'), 110_000)).split('\n')
      console.log(`[native] the network: ${answers.join(' | ')}\n${await bash('cat curl.said; cat "$HOME/.curlrc"; rm curl.said')}`)
      expect(answers[0]).toMatch(/^[234]\d\d$/)
      // what nobody allowed: curl says that the proxy refused it
      expect(answers.slice(1, 5).join(' ')).not.toMatch(/\b[23]\d\d\b/)
      // the person whose computer it is has no such rule
      expect((await fetch('https://api.github.com/')).status).toBeLessThan(500)
    })

    test('reaches the platform by the name that its addresses have, as a container does, and there only what is for a runner', async () => {
      const ask = (path: string) => `curl -s -o /dev/null -m 15 -w '%{http_code}\\n' ${MACHINE_PLATFORM_URL}${path} || echo "no way ($?)"`
      expect((await bash([ask('/internal/v1/jwks.json'), ask('/metrics'), ask('/internal/v1/admin/flags')].join('\n'))).split('\n')).toEqual(['200', '404', '404', 'exit 0'])
    })

    test('goes on while the program is killed and comes back, and is reached again', async () => {
      await bash('echo before > kept.txt')
      const keepers = readdirSync(foldersIn(FOLDER).runners).map((name) => (JSON.parse(readFileSync(join(foldersIn(FOLDER).runners, name, 'keeper.json'), 'utf8')) as { pid: number }).pid)
      const before = (await nexgile('status')).text
      expect(before).toContain('1 workspace on it')
      const killed = isWindows ? await powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'nexgile-machine.exe' -and $_.CommandLine -notmatch ' keep ' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }`) : (await run(['/usr/bin/pkill', '-9', '-f', 'nexgile-machine (run|work)'])).text
      console.log(`[native] killed ${killed}`)
      await shown('it is away', (x) => x.state !== 'works', 60_000)
      await shown('it is back', (x) => x.state === 'works', 90_000)
      expect(keepers.every(isAlive)).toBe(true)
      await page.close().catch(() => {})
      await openPage()
      expect(await bash('cat kept.txt')).toBe('before\nexit 0')
    }, 240_000)

    test('takes a new version, and the workspace goes on', async () => {
      await compile(null, join(served, PROGRAM), NEXT)
      await release({ dir: served, version: NEXT, privateKey, images: {} })
      Object.assign(m.copies[0]!.machines.releases, { readAt: Number.NEGATIVE_INFINITY })
      const update = await run([program, 'update'], 300_000)
      console.log(`[native] ${update.text}`)
      await shown('the new version', (x) => x.version === NEXT && x.state === 'works' && x.isReady, 180_000)
      await page.close().catch(() => {})
      await openPage()
      expect(await bash('cat kept.txt')).toBe('before\nexit 0')
    }, 540_000)

    test('leaves no program behind when it stops, also none that left its terminal; its files are there when it starts again', async () => {
      const began = await bash(isWindows ? 'powershell.exe -NoProfile -Command "Start-Process -WindowStyle Hidden powershell.exe \'-NoProfile -Command Start-Sleep 3000\'"' : "nohup sh -c 'trap : HUP TERM; while :; do sleep 1; done' > one.log 2>&1 &\n(cd / && nohup sleep 3000 > /dev/null 2>&1 &)\nsleep 1; cat one.log")
      const all = await ofTheAccount()
      const programs = all.filter((l) => /sleep 3000|while :/i.test(l))
      if (!programs.length) console.log(`[native] nothing was left behind: ${all.join('\n')}`)
      expect([programs.length >= (isWindows ? 1 : 2), began]).toEqual([true, 'exit 0'])
      await page.close().catch(() => {})
      await act('stop')
      await becomes('stopped')
      const left = await comes('its programs ended', 30_000, async () => ((await ofTheAccount()).length === 0 ? ['none'] : null)).catch(async () => ofTheAccount())
      expect(left).toEqual(['none'])
      await act('start')
      await becomes('running')
      await openPage()
      expect(await bash('cat kept.txt')).toBe('before\nexit 0')
      await page.close()
    }, 420_000)
  })

  test('removed: no service, no account, no folder, no rule, no program that runs', async () => {
    const removed = await nexgile('remove', '--yes')
    expect([removed.code, removed.text]).toEqual([0, expect.stringContaining('✓ Everything is gone.')])
    expect(existsSync(FOLDER)).toBe(false)
    expect((await run(isWindows ? ['net.exe', 'user', ACCOUNT.windows] : ['/usr/bin/id', ACCOUNT.macos])).code).not.toBe(0)
    if (isWindows) {
      expect((await run(['sc.exe', 'query', 'NexgileMachine'])).code).not.toBe(0)
      expect(await powershell("Get-NetFirewallRule -DisplayName 'Nexgile*' -ErrorAction SilentlyContinue | ForEach-Object DisplayName")).toBe('')
      // or, where something still holds a file of it, with the next start of Windows, and then it says so
      const home = `C:\\Users\\${ACCOUNT.windows}`
      const later = await powershell("(Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager').PendingFileRenameOperations")
      if (existsSync(home)) {
        console.log(`[native] ${home} is still there: ${removed.text}`)
        expect(later).toContain(home)
      }
      expect(await powershell("Get-Process | Where-Object { $_.Name -like 'nexgile*' } | ForEach-Object Name")).toBe('')
    } else {
      expect((await run(['/bin/launchctl', 'print', 'system/com.nexgileaidynamics.machine'])).code).not.toBe(0)
      expect((await run(['/sbin/pfctl', '-a', 'com.apple/nexgile', '-s', 'rules'])).text).not.toMatch(/^(?:block|pass)/m)
      expect(existsSync(`/Users/${ACCOUNT.macos}`)).toBe(false)
      expect((await run(['/usr/bin/pgrep', '-fl', 'nexgile-machine'])).text.trim()).toBe('')
    }
  }, 180_000)
})
