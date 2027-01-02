/**
 * MCH-11 (#2336): what `.github/workflows/machine-systems.yml` runs on a real Windows and a real Mac, which are thrown away afterwards: `bun scripts/ci.ts machine` and
 * `bun scripts/ci.ts runner`. It makes an account, rules of the firewall and a service on the computer: not for your own. Every part runs, also after one that failed,
 * and the run fails when one did. What a part wrote is in a file of `$RUNNER_TEMP/logs`, and here in full where it failed.
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { availableParallelism, tmpdir } from 'node:os'
import { join, parse, resolve } from 'node:path'
import { OUT } from './build.ts'

const ROOT = resolve(import.meta.dir, '../../..')
const isWindows = process.platform === 'win32'
const isMac = process.platform === 'darwin'
const TARGET = `${isWindows ? 'windows' : 'macos'}-${process.arch}`
// the folder of a machine may have 45 letters, and that of GitHub's Windows for temporary files is `C:\Users\RUNNER~1\AppData\Local\Temp`
if (isWindows) {
  process.env.TEMP = process.env.TMP = join(parse(ROOT).root, 'tmp')
  mkdirSync(process.env.TEMP, { recursive: true })
}
const LOGS = join(process.env.RUNNER_TEMP ?? tmpdir(), 'logs')
const say = (text: string) => process.stdout.write(`${text}\n`)

interface Result {
  name: string
  code: number
  seconds: number
  counts: string
}
const results: Result[] = []

interface Options {
  cwd?: string
  env?: Record<string, string>
  minutes?: number
  /** `administrator`: root on macOS, and GitHub's Windows is one already. `service`: as the service of this program runs, on Windows the system itself, which alone may start a program as another account. */
  as?: 'administrator' | 'service'
  /** Not a part of its own in the list. */
  quiet?: boolean
}

interface Work {
  argv: string[]
  cwd: string
  env: Record<string, string>
  log: string
}
const start = ({ argv, cwd, env, log }: Work, minutes?: number): Promise<number> =>
  Bun.spawn(argv, { cwd, env, stdin: 'ignore', stdout: Bun.file(log), stderr: Bun.file(`${log}.err`), ...(minutes && { timeout: minutes * 60_000 }), killSignal: 'SIGKILL' }).exited

/** Through the Task Scheduler, which gives back no output and no code: this script runs there again with `as-the-system <file>`, and writes them down. */
async function asTheSystem(work: Work, minutes: number): Promise<number> {
  const file = join(mkdtempSync(join(tmpdir(), 'as-')), 'work.json')
  writeFileSync(file, JSON.stringify(work))
  const schtasks = (...words: string[]) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync(['schtasks.exe', ...words])
    if (exitCode !== 0) throw new Error(`schtasks ${words[0]}: ${stdout}${stderr}`)
  }
  const name = ['/TN', 'nexgile-ci']
  schtasks('/Create', '/F', ...name, '/SC', 'ONCE', '/ST', '00:00', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/TR', `"${process.execPath}" "${import.meta.path}" as-the-system "${file}"`)
  schtasks('/Run', ...name)
  const done = `${file}.done`
  for (const end = performance.now() + minutes * 60_000; !existsSync(done) && performance.now() < end; ) await Bun.sleep(500)
  if (!existsSync(done)) schtasks('/End', ...name)
  schtasks('/Delete', '/F', ...name)
  return existsSync(done) ? Number(readFileSync(done, 'utf8')) : 124
}

async function run(name: string, argv: string[], { cwd = ROOT, env = {}, minutes = 10, as, quiet = false }: Options = {}): Promise<Result> {
  const began = performance.now()
  const all = as && isMac ? ['sudo', '-H', 'env', ...Object.entries({ PATH: process.env.PATH!, TMPDIR: '/tmp', ...env }).map(([k, v]) => `${k}=${v}`), ...argv] : argv
  const log = join(LOGS, `${name.replaceAll(/[^A-Za-z0-9.-]+/g, '_')}.log`)
  const work: Work = { argv: all, cwd, env: { ...(process.env as Record<string, string>), ...env }, log }
  const code = as === 'service' && isWindows ? await asTheSystem(work, minutes) : await start(work, minutes)
  const text = `${await Bun.file(log).text()}\n${await Bun.file(`${log}.err`).text()}`
  const counts = [...text.matchAll(/^\s*(\d+) (pass|fail|skip|todo)\s*$/gm)].map(([, n, what]) => `${n} ${what}`).join(', ')
  const result = { name, code, seconds: Math.round((performance.now() - began) / 1000), counts }
  if (!quiet) results.push(result)
  // the end of a part that hangs is what matters
  if (!quiet || code !== 0) say(`::group::${code === 0 ? 'ok' : 'FAILED'} ${name} (${result.seconds} s) ${counts}\n${text.length > 400_000 ? `… ${text.slice(-400_000)}` : text}\n::endgroup::`)
  return result
}
const bun = process.execPath
const test = (...files: string[]) => [bun, 'test', '--timeout', '60000', ...files]

/** A PostgreSQL for this run alone, by whoever runs this: it does not start as root. */
async function database(): Promise<string> {
  if (isMac && !(await Bun.file('/opt/homebrew/opt/postgresql@17/bin/initdb').exists())) await run('brew install postgresql', ['brew', 'install', '--quiet', 'postgresql@17'], { minutes: 15, env: { HOMEBREW_NO_AUTO_UPDATE: '1' } })
  const bin = isWindows ? process.env.PGBIN! : '/opt/homebrew/opt/postgresql@17/bin'
  const folder = mkdtempSync(join(tmpdir(), 'pg-'))
  const port = 5433
  await run('initdb', [join(bin, 'initdb'), '-D', join(folder, 'data'), '-U', 'postgres', '--auth=trust', '--encoding=UTF8', '--locale=C'])
  appendFileSync(join(folder, 'data', 'postgresql.conf'), `\nport = ${port}\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\nfsync = off\nmax_connections = 300\n`)
  await run('start of postgresql', [join(bin, 'pg_ctl'), '-D', join(folder, 'data'), '-l', join(LOGS, 'postgresql.log'), '-w', 'start'])
  return `postgres://postgres@127.0.0.1:${port}/postgres`
}

const PLATFORM = './apps/platform-api/src/modules/own-machines/__tests__'

async function machine(): Promise<void> {
  const whole = { NEXGILE_TEST_THIS_MACHINE: '1' }
  await run('tests of apps/own-machine', test('./apps/own-machine/test'), { as: 'service', env: whole, minutes: 30 })
  const TEST_DATABASE_URL = await database()
  await run('the program is killed at random moments', test(`${PLATFORM}/kills.integration.ts`), { as: 'service', env: { ...whole, TEST_DATABASE_URL }, minutes: 15 })
  await run('build of the program', [bun, 'apps/own-machine/scripts/build.ts', TARGET])
  await run('build of the runner', [bun, 'apps/own-machine/scripts/runner-package.ts'], { minutes: 20 })
  say(readdirSync(OUT).map((name) => `${name} ${Math.round(Bun.file(join(OUT, name)).size / 1e6)} MB`).join('\n'))
  await run('the program as a customer uses it', test(`${PLATFORM}/native.integration.ts`), { as: 'administrator', env: { ...whole, TEST_DATABASE_URL }, minutes: 40 })
}

/**
 * What a workspace on a company's own Windows or Mac does not have ("What does not work there" in docs/cloud/own-machines-windows-macos.md): the app shows it in
 * grey, and the runner does not begin it. These tests speak of Linux alone (`/proc`, the certificates of Debian, a sandbox for each person).
 */
const NOT_THERE: Record<string, string> = {
  'src/containers/': 'Docker needs Linux',
  'src/side-services/': 'databases beside the workspace need Linux',
  'src/layers/': 'the editor in the browser and the phones with Android, which come in layers, need Linux',
  'src/web-editor/': 'the editor in the browser needs a sandbox for each person',
  'src/tunnels/__tests__/shells.test.ts': 'SSH into the workspace needs a sandbox for each person',
  // these pass on a Mac, although they are not there either
  ...(isWindows && {
    'src/cloud-sign-in/': 'nothing keeps the sign-ins of one person from the commands of another',
    'src/own-secrets/': 'nothing keeps the secrets of one person from the commands of another',
    'src/phone/__tests__/program.test.ts': 'a phone with Android needs Linux',
    'src/phone/__tests__/folder.test.ts': 'a phone with Android needs Linux',
    'src/phone/__tests__/ios.test.ts': 'an iPhone needs a Mac',
  }),
}
/** These measure how long something takes, so nothing runs beside them. */
const ALONE = ['src/__tests__/runner-boot.test.ts']

/** Each file of the runner in a process of its own: one that crashes or hangs takes no other with it. */
async function runner(): Promise<void> {
  const app = join(ROOT, 'apps/cloud-runner')
  await run('a thread builds, tests and opens its pull request', test('./test/own-system.integration.test.ts'), { cwd: app, env: { NEXGILE_TEST_SIMULATOR: '1', NEXGILE_TEST_THIS_MACHINE: '1' }, minutes: 25 })
  if (isMac) await run('the sandbox of this system', test('./packages/shared/src/sandbox/__tests__/session-sandbox.test.ts'))
  const pictures = { NEXGILE_TEST_PICTURES: LOGS }
  const ownParts = ['test/own-system.integration.test.ts', 'src/screen/__tests__/own.test.ts', 'src/phone/__tests__/ios-real.test.ts']
  await run('the screen of this computer', test('./src/screen/__tests__/own.test.ts'), { cwd: app, env: pictures })
  if (isMac) await run('an iPhone in the simulator of Apple', test('./src/phone/__tests__/ios-real.test.ts'), { cwd: app, env: pictures, minutes: 25 })
  const all = [...new Bun.Glob('{src,test}/**/*.test.ts').scanSync({ cwd: app })].map((f) => f.replaceAll('\\', '/')).filter((f) => !f.includes('/fixtures/') && !ownParts.includes(f)).sort()
  const files = all.filter((file) => !Object.keys(NOT_THERE).some((part) => file.startsWith(part)))
  for (const [part, why] of Object.entries(NOT_THERE)) results.push({ name: `not run: ${part}, ${all.filter((file) => file.startsWith(part)).length} files`, code: 0, seconds: 0, counts: why })
  const began = performance.now()
  const waiting = files.filter((file) => !ALONE.includes(file))
  const ended: Result[] = []
  const one = async (file: string) => void ended.push(await run(file, test(`./${file}`), { cwd: app, minutes: 4, quiet: true }))
  for (const file of ALONE) await one(file)
  await Promise.all(Array.from({ length: Math.max(2, availableParallelism() - 1) }, async () => {
    for (let file = waiting.shift(); file; file = waiting.shift()) await one(file)
  }))
  const failed = ended.filter((r) => r.code !== 0)
  results.push({ name: `the runner's own tests, ${files.length} files`, code: failed.length, seconds: Math.round((performance.now() - began) / 1000), counts: failed.map((r) => `\n    ${r.name}: ${r.counts || `exit ${r.code}`}`).join('') })
}

if (process.argv[2] === 'as-the-system') {
  const file = process.argv[3]!
  const code = await start(JSON.parse(readFileSync(file, 'utf8')) as Work)
  // whole at once: the other one reads it as soon as it is there
  writeFileSync(`${file}.new`, String(code))
  renameSync(`${file}.new`, `${file}.done`)
  process.exit(0)
}
mkdirSync(LOGS, { recursive: true })
const parts = { machine, runner }
const part = parts[process.argv[2] as keyof typeof parts]
if (!part || process.env.CI !== 'true' || !(isWindows || isMac)) {
  say('bun scripts/ci.ts machine|runner, on a Windows or a Mac of GitHub')
  process.exit(2)
}
try {
  await part()
} catch (err) {
  results.push({ name: 'this script', code: 1, seconds: 0, counts: err instanceof Error ? (err.stack ?? err.message) : String(err) })
}
const summary = results.map((r) => `${r.code === 0 ? 'ok    ' : 'FAILED'} ${r.name} (${r.seconds} s) ${r.counts}`).join('\n')
writeFileSync(join(LOGS, 'summary.txt'), summary)
say(`\n${summary}`)
process.exit(results.some((r) => r.code !== 0) ? 1 : 0)
