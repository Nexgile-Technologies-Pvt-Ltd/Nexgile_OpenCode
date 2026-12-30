/**
 * `bun run test:libraries` (RDY-5, #2131): all six packages from the build to a program of a customer, with registries on this machine. It needs the
 * programs of four languages, PostgreSQL for `agents:dev`, and the internet for the packages of others, so it is no part of `bun test`: the workflow
 * libraries-publish.yml runs it. Nothing goes out: the registries are made up (`../made-up`), and strict where the real ones are.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { chromium } from 'playwright'
import { type ClientsWorld, startWorld } from '../../agent-clients/world.ts'
import { librariesPublish } from '../../libraries-publish.ts'
import { DOTNET, DOTNET_QUIET, run } from '../build.ts'
import { goodRun, type RunOnGitHub } from '../made-up/github.ts'
import type { MadeUpOptions } from '../made-up/server.ts'
import { LIBRARIES, type Library, REPOSITORY, type Version, versionOf } from '../packages.ts'
import { filesFrom, missingFor, publishAll, startLocal } from '../publish.ts'
import { isMarkedAt, type Keys, markWrong, type Places, standingOf } from '../registries.ts'
import { tryLibrary, type TryOptions } from '../try.ts'

/** On GitHub nothing may be left out. */
const IS_REQUIRED = process.env.NEXGILE_LIBRARIES_REQUIRED === '1'
const OLD = versionOf('1.7.0')
const NEW = versionOf('1.8.0')
const PREVIEW = versionOf('1.9.0-rc.1')
const libraryOf = (id: string): Library => LIBRARIES.find((one) => one.id === id)!

let root: string
let world: ClientsWorld
let commandLine: string
const builtIn = (version: Version): string => join(root, 'built', version.text)
const filesOf = (version: Version, libraries: readonly Library[] = LIBRARIES) => filesFrom(builtIn(version), libraries)

beforeAll(async () => {
  expect(missingFor(LIBRARIES)).toEqual([])
  // a path with a blank, everywhere
  root = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile libraries ')))
  const said: string[] = []
  const build = async (version: Version): Promise<void> => {
    const code = await librariesPublish(['--build', '--offline', '--version', version.text, '--out', builtIn(version)], { env: {}, say: (line) => void said.push(line), places: null as never, releasesFile: '' })
    if (code !== 0) throw new Error(said.join('\n'))
  }
  // one after the other, as in life: the .NET SDK takes a file with the same size and the same second for the one that it has
  ;[world] = await Promise.all([startWorld(() => {}), (async () => { for (const version of [OLD, NEW, PREVIEW]) await build(version) })()])
  mkdirSync(join(root, 'kit'))
  await run(['tar', 'xzf', filesOf(NEW, [libraryOf('npm-adk')]).get(libraryOf('npm-adk'))![0]!], { cwd: join(root, 'kit') })
  commandLine = join(root, 'kit/package/dist/nexgile-agents.mjs')
}, 180_000)
afterAll(async () => {
  await world?.end()
  if (root) rmSync(root, { recursive: true, force: true, maxRetries: 5 })
}, 60_000)

interface Local extends AsyncDisposable {
  places: Places
  keys: Keys
  env: Record<string, string | undefined>
  registries: Awaited<ReturnType<typeof startLocal>>['registries']
  /** What changed something at a registry. */
  sent(): string[]
}
let count = 0
async function local(version = NEW, options: MadeUpOptions = {}): Promise<Local> {
  const folder = join(root, `registries ${(count += 1)}`)
  mkdirSync(folder)
  const made = await startLocal(folder, version, options)
  const SENDS = /^(PUT \/npm\/|POST \/pypi\/legacy\/|POST \/maven\/.*\/upload|PUT \/nuget\/)/
  return { ...made, sent: () => made.registries.seen.map(({ method, path }) => `${method} ${path}`).filter((one) => SENDS.test(one)), [Symbol.asyncDispose]: () => made.registries.end() }
}
/** Publishes as the workflow does, and gives what it said. */
async function publish({ places, keys, env }: Local, version = NEW, libraries: readonly Library[] = LIBRARIES): Promise<{ isDone: boolean; said: string }> {
  const said: string[] = []
  const isDone = await publishAll({ files: filesOf(version, libraries), version, places, keys, env, waitMs: 20, say: (line) => void said.push(line) })
  return { isDone, said: said.join('\n') }
}
/** An empty project that gets the library and runs its first example. */
const tried = (id: string, name: string, from: TryOptions['from'], more: Partial<TryOptions> = {}) =>
  tryLibrary({ library: libraryOf(id), version: NEW, folder: join(root, 'projects', name, id), from, world, commandLine, ...more })

describe('a release', () => {
  test('sends each package once: a second run sends nothing', async () => {
    await using at = await local()
    expect(await publish(at)).toMatchObject({ isDone: true, said: expect.stringMatching(/^npm: @nexgile\/runtime 1\.8\.0 is published\n[\s\S]*NuGet: Nexgile\.Runtime 1\.8\.0 is published$/) })
    // Python has two files
    expect(at.sent()).toHaveLength(8)
    const again = await publish(at)
    expect(again).toMatchObject({ isDone: true })
    expect(again.said.match(/was there already, and was not sent again/g)).toHaveLength(6)
    expect(at.sent()).toHaveLength(8)
  })

  test('that breaks off after two of six goes on with the other four, and none is sent twice', async () => {
    await using at = await local(NEW, { faults: [{ method: 'POST', path: /^\/pypi\/legacy\/$/, status: 500, times: 100 }] })
    const broken = await publish(at)
    expect(broken.isDone).toBe(false)
    expect(broken.said).toContain('npm: @nexgile/adk 1.8.0 is published')
    expect(broken.said).toContain('Not published yet: nexgile-runtime, nexgile-adk, com.nexgile:nexgile-runtime, Nexgile.Runtime. Run the same job again: it sends these, and none of the others twice.')
    const until = at.sent().length
    at.registries.faults.length = 0
    const again = await publish(at)
    expect(again).toMatchObject({ isDone: true })
    expect(at.sent().slice(until)).toEqual(['POST /pypi/legacy/', 'POST /pypi/legacy/', 'POST /pypi/legacy/', 'POST /pypi/legacy/', 'POST /maven/api/v1/publisher/upload', 'PUT /nuget/api/v2/package'])
  }, 120_000)

  test('of Python that broke off between its two files gets the second one', async () => {
    await using at = await local()
    const library = libraryOf('pypi-runtime')
    const [wheel, source] = filesOf(NEW, [library]).get(library) as [string, string]
    const said: string[] = []
    await publishAll({ files: new Map([[library, [wheel]]]), version: NEW, ...at, say: (line) => void said.push(line) })
    expect(await standingOf(library, NEW, [wheel, source], at.places)).toEqual({ is: 'partly', missing: ['nexgile_runtime-1.8.0.tar.gz'] })
    expect(await publish(at, NEW, [library])).toMatchObject({ isDone: true })
    expect(await standingOf(library, NEW, [wheel, source], at.places)).toEqual({ is: 'same' })
  })

  test('sends nothing at all when a version is there with something else in it', async () => {
    await using at = await local()
    await publish(at, NEW, [libraryOf('nuget-runtime')])
    // somebody has built it again after a change
    const other = join(root, 'changed')
    cpSync(builtIn(NEW), other, { recursive: true })
    const [file] = readdirSync(join(other, 'nuget-runtime'))
    const preview = filesOf(PREVIEW, [libraryOf('nuget-runtime')]).get(libraryOf('nuget-runtime'))![0]!
    writeFileSync(join(other, 'nuget-runtime', file!), readFileSync(preview))
    const said: string[] = []
    const before = at.sent().length
    expect(await publishAll({ files: filesFrom(other, LIBRARIES), version: NEW, ...at, say: (line) => void said.push(line) })).toBe(false)
    expect(said).toEqual(['Nexgile.Runtime 1.8.0: it is there already, with something else in it. A version never changes: take the next one', 'nothing was published'])
    expect(at.sent()).toHaveLength(before)
  })

  test('sends nothing at all when a name belongs to somebody else', async () => {
    await using at = await local()
    await publish(at, OLD, [libraryOf('pypi-adk'), libraryOf('npm-runtime')])
    at.registries.pypi.projects.get('nexgile-adk')!.urls = { Source: 'https://github.com/somebody/else' }
    at.registries.npm.packages.get('@nexgile/runtime')!.versions['1.7.0']!.repository = { url: 'git+https://github.com/somebody/else.git' }
    const before = at.sent().length
    expect((await publish(at)).said).toBe('@nexgile/runtime 1.8.0: it belongs to somebody else\nnexgile-adk 1.8.0: it belongs to somebody else\nnothing was published')
    expect(at.sent()).toHaveLength(before)
    const said: string[] = []
    expect(await librariesPublish(['names'], { ...at, say: (line) => void said.push(line), releasesFile: join(REPOSITORY, 'packages/agent-spec/src/program-libraries/releases.json') })).toBe(0)
    expect(said).toEqual([
      'npm: @nexgile/runtime belongs to somebody else', 'npm: @nexgile/adk is free', 'PyPI: nexgile-runtime is free', 'PyPI: nexgile-adk belongs to somebody else',
      'Maven Central: com.nexgile:nexgile-runtime goes with the domain nexgile.com', 'NuGet: Nexgile.Runtime is free',
    ])
  })

  test('says what Maven Central finds wrong, and leaves nothing half done there', async () => {
    await using at = await local()
    at.registries.central.keyring = null
    const { isDone, said } = await publish(at, NEW, [libraryOf('maven-runtime')])
    expect(isDone).toBe(false)
    expect(said).toContain('Maven Central does not take it: Invalid signature for file: nexgile-runtime-1.8.0')
    expect(at.registries.central.deployments.size).toBe(0)
  })

  // a job of a branch or of a fork does not get the environment, which is open for tags only: https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments
  const ways: Array<[from: string, run: Partial<RunOnGitHub>, says: string]> = [
    ['a branch', { ref: 'refs/heads/main', environment: undefined }, 'only the push of the tag agents-v1.8.0 publishes 1.8.0'],
    ['a fork', { repository: 'somebody/Nexgile_OpenCode', environment: undefined }, 'a fork cannot'],
    ['another workflow', { workflow: 'test.yml' }, 'Another workflow than libraries-publish.yml asks'],
    ['a job outside of the environment', { environment: undefined }, 'npm does not trust this run (404)'],
    ['a job that nobody has approved', { approvals: [] }, 'Nobody has approved this run'],
  ]
  test.each(ways)('cannot come from %s', async (_, change, says) => {
    await using at = await local(NEW, { run: goodRun(NEW.text, change) })
    const said: string[] = []
    expect(await librariesPublish(['--version', NEW.text, '--from', builtIn(NEW)], { ...at, say: (line) => void said.push(line), releasesFile: '' })).toBe(1)
    expect(said.join('\n')).toContain(says)
    // without our own gate the registries that trust a workflow say no themselves. Only of the approval they know nothing: it is what opens the environment
    if (change.approvals === undefined) for (const id of ['npm-runtime', 'pypi-runtime', 'nuget-runtime']) expect((await publish(at, NEW, [libraryOf(id)])).said).toMatch(/does not trust this run/)
    expect(at.sent()).toEqual([])
  })

  test('from the tag goes out with the command of the workflow, and no key is in what it says', async () => {
    await using at = await local()
    const said: string[] = []
    const env = { ...at.env, MAVEN_CENTRAL_USERNAME: 'made-up', MAVEN_CENTRAL_PASSWORD: Buffer.from(at.keys.maven!, 'base64').toString().split(':')[1], MAVEN_GPG_KEY: at.keys.gpgKey, NUGET_USER: at.keys.nugetUser }
    // the portal wants to be asked a few times, with ten seconds between: the others are enough here
    expect(await librariesPublish(['--version', NEW.text, '--from', builtIn(NEW), '--only', 'npm-runtime,npm-adk,pypi-runtime,pypi-adk,nuget-runtime'], { ...at, env, say: (line) => void said.push(line), releasesFile: '' })).toBe(0)
    expect(said).toHaveLength(5)
    expect(said.join('\n')).not.toMatch(/npm_|pypi-[0-9a-f]{20}|oy2|PRIVATE/)
  })
})

describe.concurrent('a program of a customer', () => {
  let at: Local
  beforeAll(async () => {
    at = await local()
    for (const version of [OLD, NEW]) expect(await publish(at, version)).toMatchObject({ isDone: true })
    expect(await publish(at, PREVIEW)).toMatchObject({ isDone: true })
  }, 120_000)
  afterAll(() => at[Symbol.asyncDispose]())

  const firstOf = (...paths: Array<string | undefined>): string | undefined => paths.find((path) => path !== undefined && path !== '' && existsSync(path))
  const pythonOf = (version: string): string | undefined => Bun.spawnSync(['uv', 'python', 'find', version], { stderr: 'ignore' }).stdout.toString().trim() || undefined
  const javaOf = (version: number): string | undefined => firstOf(process.env[`JAVA_HOME_${version}_X64`], process.env[`JAVA_HOME_${version}_arm64`], `/usr/lib/jvm/java-${version}-openjdk-amd64`, `/usr/lib/jvm/temurin-${version}-jdk-amd64`)
  const sdks = Bun.spawnSync([DOTNET, '--list-sdks']).stdout.toString()
  const tries: Array<[name: string, id: string, programs: TryOptions['programs'], isHere: boolean]> = [
    ['Node.js', 'npm-runtime', undefined, true],
    ['Bun', 'npm-runtime', { isBun: true }, true],
    ['the kit for TypeScript', 'npm-adk', undefined, true],
    ...['3.10', '3.13'].map((version): (typeof tries)[number] => [`Python ${version}`, 'pypi-runtime', { python: pythonOf(version) }, pythonOf(version) !== undefined]),
    ...['3.11', '3.13'].map((version): (typeof tries)[number] => [`the kit for Python, with ${version}`, 'pypi-adk', { python: pythonOf(version) }, pythonOf(version) !== undefined]),
    ...[17, 21].map((version): (typeof tries)[number] => [`Java ${version}`, 'maven-runtime', { javaHome: javaOf(version) }, javaOf(version) !== undefined]),
    ...['8', '10'].map((version): (typeof tries)[number] => [`.NET ${version}`, 'nuget-runtime', { framework: `net${version}.0` }, new RegExp(`^${version}\\.`, 'm').test(sdks)]),
  ]
  for (const [name, id, programs, isHere] of tries) {
    test.skipIf(!isHere && !IS_REQUIRED)(`gets it with one line and runs the first example: ${name}`, async () => {
      expect(isHere).toBe(true)
      const { ran } = await tried(id, name, { places: at.places }, { programs })
      expect(ran).toMatch(/inv-1001|"topic":"refund"/)
    })
  }

  test('both kits write the same package, byte for byte', async () => {
    const [one, other] = await Promise.all(['npm-adk', 'pypi-adk'].map((id) => tried(id, 'the same', { places: at.places }, { programs: { python: pythonOf('3.13') } })))
    expect(Buffer.from(one!.made!).equals(other!.made!)).toBe(true)
  })

  test('in a page of a browser takes the same package', async () => {
    const folder = join(root, 'a page')
    mkdirSync(folder)
    writeFileSync(join(folder, 'package.json'), '{ "private": true, "type": "module" }')
    writeFileSync(join(folder, '.npmrc'), `registry=${at.places.npm}/\n`)
    await run(['npm', 'install', '--no-audit', '--no-fund', '@nexgile/runtime'], { cwd: folder, env: { npm_config_cache: join(folder, 'cache') } })
    writeFileSync(join(folder, 'page.js'), "import { Runtime } from '@nexgile/runtime'\nglobalThis.start = async (address, accessKey) => { const run = await new Runtime({ address, accessKey }).area('finance').start('refund', { letterId: 'letter-104', customerId: 'cus-1001', letter: 'The chairs of the invoice inv-1001 came broken. Please pay me my money back.' }, { key: 'letter-104' }); return (await run.result()).output }\n")
    // as a program of the customer serves it, from the address of the Runtime: a page of another address may not ask it
    const code = await (await Bun.build({ entrypoints: [join(folder, 'page.js')], target: 'browser' })).outputs[0]!.text()
    const browser = await chromium.launch()
    try {
      const page = await browser.newPage()
      await page.route(`${world.address}/a-page`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>a shop</title>' }))
      await page.goto(`${world.address}/a-page`)
      await page.addScriptTag({ content: code, type: 'module' })
      await page.waitForFunction('globalThis.start')
      expect(await page.evaluate(([address, key]) => (globalThis as unknown as { start(...of: string[]): Promise<unknown> }).start(address!, key!), [world.address, world.keys.caller])).toMatchObject({ invoiceId: 'inv-1001' })
    } finally {
      await browser.close()
    }
  })

  test('that names no version gets 1.8.0, and never the preview', async () => {
    const folder = join(root, 'no version')
    mkdirSync(folder)
    writeFileSync(join(folder, 'package.json'), '{ "private": true }')
    writeFileSync(join(folder, '.npmrc'), `registry=${at.places.npm}/\n`)
    const env = { npm_config_cache: join(folder, 'cache'), PIP_NO_CACHE_DIR: '1' }
    await run(['npm', 'install', '--no-audit', '--no-fund', '@nexgile/runtime'], { cwd: folder, env })
    await run([pythonOf('3.13') ?? 'python3', '-m', 'venv', 'python'], { cwd: folder })
    const pip = [join(folder, process.platform === 'win32' ? 'python/Scripts/python.exe' : 'python/bin/python'), '-m', 'pip', '--disable-pip-version-check']
    await run([...pip, 'install', '--index-url', at.places.pypi.simple, 'nexgile-runtime'], { cwd: folder, env })
    const versions = async () => [
      (JSON.parse(readFileSync(join(folder, 'node_modules/@nexgile/runtime/package.json'), 'utf8')) as { version: string }).version,
      /^Version: (.*)$/m.exec(await run([...pip, 'show', 'nexgile-runtime'], { cwd: folder }))![1]!.trim(),
    ]
    expect(await versions()).toEqual(['1.8.0', '1.8.0'])
    // whoever wants the preview says so
    await run(['npm', 'install', '--no-audit', '--no-fund', '@nexgile/runtime@next'], { cwd: folder, env })
    await run([...pip, 'install', '--index-url', at.places.pypi.simple, '--pre', '--upgrade', 'nexgile-runtime'], { cwd: folder, env })
    expect(await versions()).toEqual(['1.9.0-rc.1', '1.9.0rc1'])
  })

  test.each(['npm-runtime', 'pypi-runtime', 'maven-runtime', 'nuget-runtime'])('goes from one version to the next with one line: %s', async (id) => {
    const folder = join(root, 'from one to the next', id)
    await tryLibrary({ library: libraryOf(id), version: OLD, folder, from: { places: at.places }, world, commandLine })
    const [home, env] = [`${folder}-home`, { NEXGILE_RUNTIME: world.address, NEXGILE_ACCESS_KEY: world.keys.caller }]
    const go = (command: string[]): Promise<string> => run(command, { cwd: folder, env: { ...DOTNET_QUIET, ...env, HOME: home, NUGET_PACKAGES: join(home, 'nuget'), npm_config_cache: join(home, 'npm'), PIP_NO_CACHE_DIR: '1' } })
    const python = join(folder, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
    const steps: Record<string, () => Promise<string>> = {
      'npm-runtime': async () => (await go(['npm', 'install', '--no-audit', '--no-fund', '@nexgile/runtime@1.8.0'])) + (await go(['node', 'refund.mjs'])),
      'pypi-runtime': async () => (await go([python, '-m', 'pip', 'install', '--index-url', at.places.pypi.simple, '--upgrade', 'nexgile-runtime==1.8.0'])) + (await go([python, 'refund.py'])),
      'maven-runtime': async () => {
        writeFileSync(join(folder, 'pom.xml'), readFileSync(join(folder, 'pom.xml'), 'utf8').replace('<version>1.7.0</version>', '<version>1.8.0</version>'))
        await go(['mvn', '-B', '-q', '-s', 'settings.xml', `-Dmaven.repo.local=${join(folder, 'store')}`, 'compile'])
        return go(['java', '-cp', [join(folder, 'store/com/nexgile/nexgile-runtime/1.8.0/nexgile-runtime-1.8.0.jar'), join(folder, 'target/classes')].join(process.platform === 'win32' ? ';' : ':'), 'Refund'])
      },
      'nuget-runtime': async () => (await go([DOTNET, 'add', 'package', 'Nexgile.Runtime', '--version', '1.8.0'])) + (await go([DOTNET, 'run', '-v', 'q'])),
    }
    expect(await steps[id]!()).toContain('inv-1001')
  })

  test.each(LIBRARIES.map(({ id }) => id))('gets it through the mirror of a company, with a name and a password: %s', async (id) => {
    const login = { name: 'mirror@acme.test', password: 'p@ss:w/rd 1' }
    await using mirror = await local(NEW)
    await publish(mirror, NEW, [libraryOf(id)])
    mirror.registries.setMirror(login)
    // without the password nobody gets anything
    await expect(tried(id, 'no password', { places: mirror.places })).rejects.toThrow()
    expect((await tried(id, 'a mirror', { places: mirror.places, login })).ran).toMatch(/inv-1001|refund/)
  }, 120_000)

  test.each(['npm-runtime', 'pypi-runtime', 'pypi-adk', 'maven-runtime', 'nuget-runtime'])('gets it as a file, without internet: %s', async (id) => {
    const files = filesOf(NEW, [libraryOf(id)]).get(libraryOf(id))!
    expect((await tried(id, 'files', { files })).ran).toMatch(/inv-1001|refund/)
  })

  // it uses packages of others, which npm keeps in its cache: docs/agents/kit-typescript.md, "Without internet"
  test('carries the kit for TypeScript into a network without internet, with the folder in which npm keeps what it has fetched', async () => {
    const [kit] = filesOf(NEW, [libraryOf('npm-adk')]).get(libraryOf('npm-adk'))!
    const [outside, inside] = [join(root, 'the kit outside'), join(root, 'the kit inside')]
    mkdirSync(outside)
    cpSync(kit!, join(outside, basename(kit!)))
    writeFileSync(join(outside, 'package.json'), '{ "name": "my-agents", "version": "1.0.0", "private": true, "type": "module" }')
    const npm = (folder: string, registry: string, ...args: string[]): Promise<string> => run(['npm', ...args, '--cache', './npm-cache', '--no-audit', '--no-fund'], { cwd: folder, env: { npm_config_registry: registry, npm_config_userconfig: join(root, 'no npmrc') } })
    await npm(outside, `${at.places.npm}/`, 'install', `./${basename(kit!)}`)
    rmSync(join(outside, 'node_modules'), { recursive: true })
    cpSync(outside, inside, { recursive: true })
    rmSync(outside, { recursive: true })
    // nobody answers there
    await npm(inside, 'http://127.0.0.1:9/', 'ci', '--offline')
    expect(await run(['node', join(inside, 'node_modules/@nexgile/adk/dist/nexgile-agents.mjs'), 'init', 'my-agent'], { cwd: inside })).toContain('my-agent')
    expect(await run(['node', join(inside, 'node_modules/@nexgile/adk/dist/nexgile-agents.mjs'), 'check', 'my-agent'], { cwd: inside })).toBeDefined()
  })
})

describe('a version that is wrong', () => {
  test('is marked where a program can do it, and otherwise the command says what a person does', async () => {
    await using at = await local()
    await publish(at)
    const options = { places: at.places, keys: { npm: at.registries.shared.personToken, nuget: at.registries.shared.personToken } }
    const why = 'It loses files. Take 1.8.1'
    const marks = await Promise.all(LIBRARIES.map((library) => markWrong(library, NEW, why, options)))
    expect(marks.map(({ isMarked }) => isMarked)).toEqual([true, true, false, false, null, true])
    expect(marks[2]!.says).toBe('PyPI lets only a person do it: https://pypi.org/manage/project/nexgile-runtime/release/1.8.0/, Options, Yank, with the reason "It loses files. Take 1.8.1"')
    at.registries.pypi.yank('nexgile-runtime', '1.8.0', why)
    expect(await isMarkedAt(libraryOf('pypi-runtime'), NEW, at.places)).toBe(true)

    const folder = join(root, 'a wrong one')
    mkdirSync(folder)
    writeFileSync(join(folder, 'package.json'), '{ "private": true }')
    writeFileSync(join(folder, '.npmrc'), `registry=${at.places.npm}/\n`)
    // it is still there for whoever has written it down, and says what is wrong with it
    const npm = Bun.spawn([Bun.which('npm')!, 'install', '--no-audit', '--no-fund', '@nexgile/runtime@1.8.0'], { cwd: folder, env: { ...process.env, npm_config_cache: join(folder, 'cache') }, stdout: 'ignore', stderr: 'pipe' })
    expect([await new Response(npm.stderr).text(), await npm.exited]).toEqual([expect.stringContaining(why), 0])
    // the next one can go out
    expect(await publish(at, PREVIEW)).toMatchObject({ isDone: true })
  })

  test('is written into our own list, from which the pages read', async () => {
    await using at = await local()
    const releasesFile = join(root, 'releases.json')
    writeFileSync(releasesFile, '[]\n')
    const said: string[] = []
    const command = (...args: string[]) => librariesPublish(args, { ...at, env: {}, say: (line) => void said.push(line), releasesFile })
    // not before every registry has it
    await publish(at, NEW, LIBRARIES.slice(0, 5))
    expect([await command('note', '1.8.0'), said.pop(), readFileSync(releasesFile, 'utf8')]).toEqual([1, 'NuGet does not have Nexgile.Runtime 1.8.0', '[]\n'])
    await publish(at, NEW)
    expect([await command('note', '1.8.0'), JSON.parse(readFileSync(releasesFile, 'utf8'))]).toEqual([0, [{ version: '1.8.0' }]])
    expect(await command('note', '1.8.0')).toBe(0)
    expect(await command('mark-wrong', '1.8.0', '--reason', 'It loses files')).toBe(0)
    expect(JSON.parse(readFileSync(releasesFile, 'utf8'))).toEqual([{ version: '1.8.0', wrong: 'It loses files' }])
    expect(await command('mark-wrong', '1.8.0')).toBe(2)
  })
})
