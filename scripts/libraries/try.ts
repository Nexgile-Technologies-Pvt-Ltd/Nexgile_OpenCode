/**
 * Whether a package is good for a customer (RDY-5): an empty project in an empty folder gets it with the one line of the guide, from the registry or
 * as a file, and then the first example runs against a real Runtime (`agents:dev`). Every program has a home and a store of packages of its own, so
 * nothing that this machine has already can help.
 */
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { Runtime } from '../../sdks/clients/typescript/src/index.ts'
import type { ClientsWorld } from '../agent-clients/world.ts'
import { RELEASE_KEY_FILE } from '../agents-dev.ts'
import { DOTNET, DOTNET_QUIET, run } from './build.ts'
import { type Library, REPOSITORY, type Version } from './packages.ts'
import type { Places } from './registries.ts'

const IS_WINDOWS = process.platform === 'win32'
/** The example of the guide that shows a letter going in, for each language. */
const EXAMPLES = join(REPOSITORY, 'sdks/clients')

export interface TryOptions {
  library: Library
  version: Version
  /** An empty folder. It may have spaces in its name. */
  folder: string
  /** From a registry, or without internet from the files of this library. */
  from: { places: Places; login?: { name: string; password: string } } | { files: readonly string[] }
  world: ClientsWorld
  /** The command line of the kits, which has one file and reads what Python writes. */
  commandLine: string
  /** Programs of a certain version: `{ python: '/opt/python3.10/bin/python3' }`. */
  programs?: { python?: string; javaHome?: string; framework?: string; isBun?: boolean } | undefined
}

export interface Tried {
  /** What was run to install it, as the guide says it. */
  installed: string
  /** What came out in the end. */
  ran: string
  /** Of a kit: the package that it wrote, for a look whether both write the same. */
  made?: Uint8Array
}

type Trial = (options: TryOptions & { env: Record<string, string>; go: (command: string[], env?: Record<string, string>) => Promise<string> }) => Promise<Tried>

const write = (folder: string, name: string, text: string): void => writeFileSync(join(folder, name), text)
const loggedIn = (address: string, login: { name: string; password: string } | undefined): string => (login === undefined ? address : address.replace('://', `://${encodeURIComponent(login.name)}:${encodeURIComponent(login.password)}@`))
const xml = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
/** What the first example says was done about the letter. The same letter in every language, so only the first one books it. */
function outputOf(said: string): string {
  const [, output] = /^run\.started\n[\s\S]*\nrun\.done\n([\s\S]*\binv-1001\b[\s\S]*)$/.exec(said.replaceAll('\r\n', '\n')) ?? []
  if (output === undefined) throw new Error(`The first example ran, and it does not say what it has to:\n${said.slice(-1_500)}`)
  return output.trim().replaceAll(/\s+/g, ' ')
}

const installWithNpm = async ({ library, version, folder, from, programs, go }: Parameters<Trial>[0]): Promise<string> => {
  write(folder, 'package.json', '{ "name": "my-program", "version": "1.0.0", "private": true, "type": "module" }\n')
  let what = `${library.name}@${version.text}`
  if ('files' in from) {
    what = from.files[0]!
    write(folder, '.npmrc', 'offline=true\n')
  } else {
    const { npm } = from.places
    write(folder, '.npmrc', `registry=${npm}/\n${from.login ? `${npm.replace(/^https?:/, '')}/:_auth=${Buffer.from(`${from.login.name}:${from.login.password}`).toString('base64')}\n` : ''}`)
  }
  const command = programs?.isBun ? [process.execPath, 'add', what] : ['npm', 'install', '--no-audit', '--no-fund', what]
  await go(command)
  const found = JSON.parse(readFileSync(join(folder, 'node_modules', library.name, 'package.json'), 'utf8')) as { version: string }
  if (found.version !== version.text) throw new Error(`${library.name} ${found.version} came, and not ${version.text}`)
  return programs?.isBun ? `bun add ${what}` : `npm install ${what}`
}

const installWithPip = async ({ library, version, folder, from, programs, go }: Parameters<Trial>[0]): Promise<{ installed: string; python: string }> => {
  await go([programs?.python ?? process.env.PYTHON ?? (IS_WINDOWS ? 'python' : 'python3'), '-m', 'venv', '.venv'])
  const python = join(folder, '.venv', IS_WINDOWS ? 'Scripts/python.exe' : 'bin/python')
  const what = 'files' in from ? from.files.find((file) => file.endsWith('.whl'))! : `${library.name}==${version.python}`
  await go([python, '-m', 'pip', 'install', '--disable-pip-version-check', ...('files' in from ? ['--no-index'] : ['--index-url', loggedIn(from.places.pypi.simple, from.login)]), what])
  return { installed: `pip install ${what}`, python }
}

/** The first example of a README, as whoever has installed the package reads it. */
function firstExample(readme: string, language: string): string {
  const [, code] = new RegExp(`^\`\`\`${language}\\r?\\n([\\s\\S]*?)^\`\`\``, 'm').exec(readme) ?? []
  if (code === undefined) throw new Error('The README of the package shows no example')
  return code
}

/** Packs and signs a package that a kit has written, brings it into the area as somebody does it who releases one, and runs it. */
async function runPackage({ folder, world, go }: Parameters<Trial>[0], commandLine: string[], of: string): Promise<Pick<Tried, 'ran' | 'made'>> {
  await go([...commandLine, 'build', of, '--out', 'letters.tar.gz'])
  await go([...commandLine, 'sign', of, '--released-by', 'person:mia@acme.test', '--key-file', join(world.folder, RELEASE_KEY_FILE), '--out', 'letters.release.tar.gz'])
  const { release } = (await world.as('admin@acme.test', 'POST', 'finance/releases', new Uint8Array(readFileSync(join(folder, 'letters.release.tar.gz'))))) as { release: { id: string; isActive: boolean } }
  if (!release.isActive) await world.as('admin@acme.test', 'POST', `finance/releases/${release.id}/activate`, { reason: 'For the tests of the libraries' })
  const input = { letterId: `letter-${crypto.randomUUID().slice(0, 8)}`, letter: 'The lamp arrived broken. I want my money back.' }
  // a person starts it, as its file says
  const { runId } = (await world.as('admin@acme.test', 'POST', 'finance/workflows/sort-letter/runs', { input })) as { runId: string }
  const { output } = await new Runtime({ address: world.address, accessKey: world.keys.caller }).area('finance').run(runId).result({ limitMs: 60_000 })
  if (!Bun.deepEquals(output, { topic: 'refund' })) throw new Error(`The first example ran, and what comes out is wrong: ${JSON.stringify(output)}`)
  return { ran: JSON.stringify(output), made: new Uint8Array(readFileSync(join(folder, 'letters.tar.gz'))) }
}

const TRIALS: Record<string, Trial> = {
  async 'npm-runtime'(options) {
    const installed = await installWithNpm(options)
    cpSync(join(EXAMPLES, 'typescript/examples/refund.mjs'), join(options.folder, 'refund.mjs'))
    return { installed, ran: outputOf(await options.go([options.programs?.isBun ? process.execPath : 'node', 'refund.mjs'])) }
  },
  async 'pypi-runtime'(options) {
    const { installed, python } = await installWithPip(options)
    cpSync(join(EXAMPLES, 'python/examples/refund.py'), join(options.folder, 'refund.py'))
    return { installed, ran: outputOf(await options.go([python, '-X', 'dev', '-W', 'error', 'refund.py'])) }
  },
  async 'maven-runtime'({ library, version, folder, from, programs, go }) {
    const [group, artifact] = library.name.split(':') as [string, string]
    const store = join(folder, 'store')
    const env: Record<string, string> = programs?.javaHome === undefined ? {} : { JAVA_HOME: programs.javaHome }
    const program = (name: string): string => (programs?.javaHome === undefined ? name : join(programs.javaHome, 'bin', name))
    mkdirSync(join(folder, 'src/main/java'), { recursive: true })
    cpSync(join(EXAMPLES, 'java/examples/Refund.java'), join(folder, 'src/main/java/Refund.java'))
    if ('files' in from) {
      // without Maven, as somebody does it who has only the file
      const jar = from.files.find((file) => file.endsWith(`${artifact}-${version.text}.jar`))!
      await go([program('javac'), '-cp', jar, '-d', 'classes', 'src/main/java/Refund.java'])
      return { installed: `javac -cp ${artifact}-${version.text}.jar`, ran: outputOf(await go([program('java'), '-cp', [jar, 'classes'].join(delimiter), 'Refund'])) }
    }
    write(folder, 'pom.xml', `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>test.acme</groupId><artifactId>my-program</artifactId><version>1</version>
  <properties><maven.compiler.release>17</maven.compiler.release><project.build.sourceEncoding>UTF-8</project.build.sourceEncoding></properties>
  <dependencies><dependency><groupId>${group}</groupId><artifactId>${artifact}</artifactId><version>${version.text}</version></dependency></dependencies>
</project>
`)
    write(folder, 'settings.xml', `<settings><mirrors><mirror><id>company</id><mirrorOf>*</mirrorOf><url>${xml(from.places.maven.repository)}</url></mirror></mirrors>${from.login ? `<servers><server><id>company</id><username>${xml(from.login.name)}</username><password>${xml(from.login.password)}</password></server></servers>` : ''}</settings>\n`)
    await go(['mvn', '-B', '-q', '-s', 'settings.xml', `-Dmaven.repo.local=${store}`, 'compile'], env)
    const jar = join(store, ...group.split('.'), artifact, version.text, `${artifact}-${version.text}.jar`)
    return { installed: `<artifactId>${artifact}</artifactId> <version>${version.text}</version>, mvn compile`, ran: outputOf(await go([program('java'), '-cp', [jar, join(folder, 'target/classes')].join(delimiter), 'Refund'])) }
  },
  async 'nuget-runtime'({ library, version, folder, from, programs, go }) {
    // A newer SDK gets the program `MyProgram` for an older framework from nuget.org, for any project. Without internet it does without, and `dotnet run` starts the file with the code
    const withoutInternet = 'files' in from ? '<UseAppHost>false</UseAppHost>' : ''
    write(folder, 'MyProgram.csproj', `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType>${withoutInternet}<TargetFramework>${programs?.framework ?? 'net8.0'}</TargetFramework><RollForward>Major</RollForward><Nullable>enable</Nullable><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
</Project>
`)
    write(folder, 'Program.cs', 'await Refund.RunAsync();\n')
    cpSync(join(EXAMPLES, 'csharp/examples/Refund.cs'), join(folder, 'Refund.cs'))
    const source = 'files' in from ? join(from.files[0]!, '..') : from.places.nuget.index
    const login = 'files' in from ? undefined : from.login
    write(folder, 'NuGet.config', `<configuration>
  <packageSources><clear /><add key="company" value="${xml(source)}"${source.startsWith('http:') ? ' allowInsecureConnections="true"' : ''} /></packageSources>
${login ? `  <packageSourceCredentials><company><add key="Username" value="${xml(login.name)}" /><add key="ClearTextPassword" value="${xml(login.password)}" /></company></packageSourceCredentials>\n` : ''}</configuration>
`)
    await go([DOTNET, 'add', 'package', library.name, '--version', version.text])
    return { installed: `dotnet add package ${library.name} --version ${version.text}`, ran: outputOf(await go([DOTNET, 'run', '-v', 'q'])) }
  },
  async 'npm-adk'(options) {
    const { folder, go } = options
    const installed = await installWithNpm(options)
    const [file, code] = [join(folder, 'src/index.ts'), firstExample(readFileSync(join(folder, 'node_modules', options.library.name, 'README.md'), 'utf8'), 'ts')]
    mkdirSync(join(folder, 'src'))
    writeFileSync(file, code)
    write(folder, 'package.json', JSON.stringify({ ...(JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) as object), nexgile: { entry: 'src/index.ts' } }))
    const command = ['node', join(folder, 'node_modules/@nexgile/adk/dist/nexgile-agents.mjs')]
    await go([...command, 'check', '.'])
    const tried = await runPackage(options, command, '.')
    // a mistake is named with the line of the project, and not with one inside the package that was installed
    writeFileSync(file, code.replace("money('0.05', 'EUR')", "money('five', 'EUR')"))
    const said = await go([...command, 'check', '.']).then(() => 'nothing', (error: Error) => error.message)
    if (!/src\/index\.ts:\d+/.test(said)) throw new Error(`The kit does not say in which line of the project a mistake is:\n${said}`)
    return { installed, ...tried }
  },
  async 'pypi-adk'(options) {
    const { folder, go, commandLine } = options
    const { installed, python } = await installWithPip(options)
    write(folder, 'hello.py', firstExample(await go([python, '-c', `import importlib.metadata as all, sys; sys.stdout.buffer.write(all.metadata('${options.library.name}').get_payload().encode())`]), 'python'))
    await go([python, '-X', 'dev', '-W', 'error', '-m', 'nexgile_adk', 'write', 'hello.py', 'dist/hello'])
    await go([python, '-m', 'nexgile_adk', 'check', 'hello.py'], { NEXGILE_AGENTS: commandLine })
    return { installed, ...(await runPackage(options, ['node', commandLine], 'dist/hello')) }
  },
}

/** Installs the library into an empty project and runs its first example. Fails with what the program said. */
export async function tryLibrary(options: TryOptions): Promise<Tried> {
  const { library, folder, world } = options
  const trial = TRIALS[library.id]
  if (!trial) throw new Error(`Nobody knows how to try ${library.id}`)
  mkdirSync(folder, { recursive: true })
  if (readdirSync(folder).length > 0) throw new Error(`${folder} is not empty`)
  const home = join(folder, '..', `${library.id}-home`)
  mkdirSync(home, { recursive: true })
  const key = world.keys.caller
  const env = {
    ...DOTNET_QUIET, HOME: home, USERPROFILE: home, NUGET_PACKAGES: join(home, 'nuget'), npm_config_cache: join(home, 'npm'), BUN_INSTALL_CACHE_DIR: join(home, 'bun'), PIP_NO_CACHE_DIR: '1', PIP_CONFIG_FILE: IS_WINDOWS ? 'nul' : '/dev/null', PYTHONPATH: '',
    NEXGILE_RUNTIME: world.address, NEXGILE_ACCESS_KEY: key, NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
  }
  const hide = [key, ...('places' in options.from && options.from.login ? [options.from.login.password, encodeURIComponent(options.from.login.password)] : [])]
  return trial({ ...options, env, go: (command, more = {}) => run(command, { cwd: folder, env: { ...env, ...more }, hide, minutes: 5 }) })
}
