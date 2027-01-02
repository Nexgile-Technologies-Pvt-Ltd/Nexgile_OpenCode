/**
 * The programs of others that make a client out of our description of the API, each at the version with which it was tried, and how what they make is
 * built. What stands here is also in the guide (docs/agents/programs-from-the-api.md).
 */
import { createHash } from 'node:crypto'
import { copyFileSync, cpSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { ApiFileVersion } from '@nexgile/agent-spec/api-file'
import { DOTNET, DOTNET_QUIET, REST } from '../agent-clients/hands.ts'

const HERE = import.meta.dir
const ROOT = resolve(HERE, '../..')
export const FOLDER = join(ROOT, 'infra/.data/made-programs')
const TOOLS = join(FOLDER, 'tools')
const PYTHON = join(TOOLS, 'python/bin/python')
const BIN = join(TOOLS, 'node/node_modules/.bin')

/** From Maven Central. */
const GENERATOR = { version: '7.29.0', digest: 'e4eec5f1bb97f11f625822089f2cfe03fe3d8ac7e1fd7af23921bc39cc502139' }
const JAR = join(TOOLS, `openapi-generator-${GENERATOR.version}.jar`)
const PIP = ['openapi-python-client==0.30.0', 'openapi-spec-validator==0.9.0', 'pydantic==2.14.4', 'python-dateutil==4.0.0', 'urllib3==2.8.1', 'typing-extensions==4.16.0']
const NODE = { '@hey-api/openapi-ts': '0.99.0', '@redocly/cli': '2.99.0', 'openapi-fetch': '0.17.0', 'openapi-typescript': '7.13.0', typescript: '5.9.3' }

export interface Made { code: number; said: string }
export async function ran(command: string[], { cwd = ROOT, env = {} }: { cwd?: string; env?: Record<string, string> } = {}): Promise<Made> {
  const child = Bun.spawn(command, { cwd, env: { ...process.env, ...env } as Record<string, string>, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  const [out, wrong, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, said: `${out}${wrong}` }
}
const NEEDS = {
  async jar() {
    if (existsSync(JAR)) return
    const answer = await fetch(`https://repo1.maven.org/maven2/org/openapitools/openapi-generator-cli/${GENERATOR.version}/openapi-generator-cli-${GENERATOR.version}.jar`)
    const bytes = new Uint8Array(await answer.arrayBuffer())
    const digest = createHash('sha256').update(bytes).digest('hex')
    if (!answer.ok || digest !== GENERATOR.digest) throw new Error(`openapi-generator ${GENERATOR.version} could not be taken: ${answer.status}, ${digest}`)
    writeFileSync(`${JAR}.new`, bytes)
    renameSync(`${JAR}.new`, JAR)
  },
  async pip() {
    if (existsSync(PYTHON)) return
    for (const command of [['python3', '-m', 'venv', join(TOOLS, 'python')], [PYTHON, '-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', ...PIP]]) {
      const { code, said } = await ran(command)
      if (code === 0) continue
      rmSync(join(TOOLS, 'python'), { recursive: true, force: true })
      throw new Error(said)
    }
  },
  async node() {
    if (existsSync(BIN)) return
    mkdirSync(join(TOOLS, 'node'), { recursive: true })
    writeFileSync(join(TOOLS, 'node/package.json'), JSON.stringify({ private: true, dependencies: NODE }))
    const { code, said } = await ran(['npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: join(TOOLS, 'node') })
    if (code !== 0) throw new Error(said)
  },
}

/** What is made of which file, and the commands. `folder` has `api.json`, and `made` is where the program goes. */
export interface Maker {
  needs: Array<keyof typeof NEEDS>
  version: ApiFileVersion
  /** A later Runtime can answer with a word that is new: a language that is strict about a list wants the open one. */
  words: 'fixed' | 'open'
  make(folder: string): string[][]
  /** Builds or checks everything that was made, not only what the small program needs. */
  build(folder: string): string[][]
  /** The small program of this folder, which was copied beside `made`. Without it there is none. */
  run?(folder: string): { command: string[]; env?: Record<string, string> }
  env?: Record<string, string>
}

// `_JAVA_OPTIONS` of a machine prints a line of its own, and a proxy of a machine is not for 127.0.0.1
const generator = (folder: string, language: string, ...more: string[]): string[] =>
  ['java', '-Xmx3g', '-jar', JAR, 'generate', '-i', join(folder, 'api.json'), '-g', language, '-o', join(folder, 'made'), '--global-property=apiTests=false,modelTests=false,apiDocs=false,modelDocs=false', ...more]
/** Otherwise what was made takes no field that it does not know. */
const GOES_ON = 'disallowAdditionalPropertiesIfNotPresent=false'
const checked = (folder: string, include: string[]): string[] => {
  const options = { strict: true, noEmit: true, target: 'es2022', module: 'esnext', moduleResolution: 'bundler', lib: ['es2023', 'dom', 'dom.iterable'], types: ['node'], typeRoots: [join(ROOT, 'node_modules/@types')], skipLibCheck: true, allowImportingTsExtensions: true }
  writeFileSync(join(folder, 'tsconfig.json'), JSON.stringify({ compilerOptions: { ...options, baseUrl: folder, paths: { '*': [`${TOOLS}/node/node_modules/*`] } }, include }))
  return [join(BIN, 'tsc'), '-p', folder]
}

export const MAKERS: Record<string, Maker> = {
  python: {
    needs: ['jar', 'pip'], version: '3.1', words: 'open',
    make: (folder) => [generator(folder, 'python', '--additional-properties=packageName=made')],
    build: (folder) => [[PYTHON, '-W', 'ignore', '-c', 'import made, pkgutil, importlib\nfor one in pkgutil.walk_packages(made.__path__, "made."): importlib.import_module(one.name)']].map((command) => ['env', `PYTHONPATH=${join(folder, 'made')}`, ...command]),
    run: (folder) => ({ command: [PYTHON, '-W', 'ignore', 'main.py'], env: { PYTHONPATH: join(folder, 'made') } }),
  },
  'python-client': {
    needs: ['pip'], version: '3.1', words: 'open',
    make: (folder) => [[PYTHON, '-m', 'openapi_python_client', 'generate', '--path', join(folder, 'api.json'), '--output-path', join(folder, 'made/made'), '--overwrite', '--meta', 'none']],
    build: (folder) => [['env', `PYTHONPATH=${join(folder, 'made')}`, PYTHON, '-c', 'import made, pkgutil, importlib\nfor one in pkgutil.walk_packages(made.__path__, "made."): importlib.import_module(one.name)']],
    run: (folder) => ({ command: [PYTHON, 'main.py'], env: { PYTHONPATH: join(folder, 'made') } }),
  },
  'openapi-fetch': {
    needs: ['node'], version: '3.1', words: 'fixed',
    make: (folder) => [[join(BIN, 'openapi-typescript'), join(folder, 'api.json'), '-o', join(folder, 'made/api.d.ts')]],
    build: (folder) => [checked(folder, ['made/api.d.ts', 'main.ts'])],
    run: () => ({ command: [process.execPath, 'main.ts'], env: { NODE_PATH: join(TOOLS, 'node/node_modules') } }),
  },
  'hey-api': {
    needs: ['node'], version: '3.1', words: 'fixed',
    make: (folder) => [[join(BIN, 'openapi-ts'), '-i', join(folder, 'api.json'), '-o', join(folder, 'made'), '-c', '@hey-api/client-fetch']],
    build: (folder) => [checked(folder, ['made/index.ts'])],
  },
  'typescript-fetch': {
    needs: ['jar', 'node'], version: '3.1', words: 'fixed',
    make: (folder) => [generator(folder, 'typescript-fetch', '--additional-properties=importFileExtension=.ts')],
    build: (folder) => [checked(folder, ['made/index.ts', 'main.ts'])],
    run: () => ({ command: [process.execPath, 'main.ts'] }),
  },
  go: {
    needs: ['jar'], version: '3.1', words: 'open',
    // two counts there are called `test` and `has_test`, and the Go that is made asks with `HasTest` whether `test` is there
    make: (folder) => [generator(folder, 'go', `--additional-properties=packageName=made,${GOES_ON}`, '--name-mappings=has_test=alreadyTest', '--git-host=example.com', '--git-user-id=programs', '--git-repo-id=made')],
    build(folder) {
      // the package for choices that the generator names, in the version that it names
      const commands = [['go', 'mod', 'tidy', '-C', join(folder, 'made')], ['go', 'build', '-C', join(folder, 'made'), './...']]
      if (!existsSync(join(folder, 'main.go'))) return commands
      writeFileSync(join(folder, 'go.mod'), 'module example.com/program\n\ngo 1.23\n\nrequire example.com/programs/made v0.0.0\n\nreplace example.com/programs/made => ./made\n')
      return [...commands, ['go', 'mod', 'tidy', '-C', folder], ['go', 'build', '-C', folder, '-o', 'program', '.']]
    },
    run: () => ({ command: ['./program'] }),
  },
  java: {
    needs: ['jar'], version: '3.1', words: 'open',
    // one thing for all that a call takes: a list of fifty places would change with every new one
    make: (folder) => [generator(folder, 'java', '--additional-properties=library=native,apiPackage=made.api,modelPackage=made.model,invokerPackage=made,useSingleRequestParameter=true', '--parameter-name-mappings=wait=waitUntil')],
    build(folder) {
      const program = join(folder, 'Main.java')
      if (existsSync(program)) copyFileSync(program, join(folder, 'made/src/main/java/Main.java'))
      return [['mvn', '-q', '-B', '-f', join(folder, 'made/pom.xml'), ...(process.env.MAVEN_SETTINGS ? ['-s', process.env.MAVEN_SETTINGS] : []), '-DskipTests', 'compile', 'dependency:copy-dependencies', `-DoutputDirectory=${join(folder, 'jars')}`]]
    },
    run: (folder) => ({ command: ['java', '-Dfile.encoding=UTF-8', '-Dstdout.encoding=UTF-8', '-cp', `${join(folder, 'made/target/classes')}:${join(folder, 'jars')}/*`, 'Main'] }),
  },
  csharp: {
    // 3.1 fixes a value to `true`, and the C# of it does not compile
    needs: ['jar'], version: '3.0', words: 'open', env: DOTNET_QUIET,
    make: (folder) => [generator(folder, 'csharp', `--additional-properties=packageName=Made,targetFramework=net8.0,${GOES_ON}`)],
    build(folder) {
      rmSync(join(folder, 'made/src/Made.Test'), { recursive: true, force: true })
      const library = join(folder, 'made/src/Made/Made.csproj')
      const program = join(folder, 'program')
      if (!existsSync(join(folder, 'Program.cs'))) return [[DOTNET, 'build', '-v', 'q', '--nologo', library]]
      mkdirSync(program, { recursive: true })
      copyFileSync(join(folder, 'Program.cs'), join(program, 'Program.cs'))
      writeFileSync(join(program, 'Program.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><RollForward>Major</RollForward><Nullable>enable</Nullable><ImplicitUsings>enable</ImplicitUsings></PropertyGroup><ItemGroup><ProjectReference Include="${library}" /></ItemGroup></Project>\n`)
      return [[DOTNET, 'build', '-v', 'q', '--nologo', program]]
    },
    run: () => ({ command: [DOTNET, 'program/bin/Debug/net8.0/Program.dll'] }),
  },
}

/** What others ask of such a file before they take it. Python's checker takes the type `file` of 2.0 for a mistake. */
export const CHECKS: Record<string, { needs: Maker['needs']; versions: readonly ApiFileVersion[]; command(file: string): string[] }> = {
  redocly: { needs: ['node'], versions: ['3.1', '3.0', '2.0'], command: (file) => [join(BIN, 'redocly'), 'lint', '--extends=spec', file] },
  'openapi-spec-validator': { needs: ['pip'], versions: ['3.1', '3.0'], command: (file) => [PYTHON, '-m', 'openapi_spec_validator', file] },
}

export async function prepared(needs: Maker['needs']): Promise<void> {
  mkdirSync(TOOLS, { recursive: true })
  for (const need of needs) await NEEDS[need]()
}

/** Makes the program of this file and builds it. What is wrong with it is thrown. */
export async function madeFrom(name: string, text: string, { folder, withProgram }: { folder: string; withProgram: boolean }): Promise<void> {
  const maker = MAKERS[name]!
  await prepared(maker.needs)
  rmSync(folder, { recursive: true, force: true })
  mkdirSync(join(folder, 'made'), { recursive: true })
  writeFileSync(join(folder, 'api.json'), text)
  if (withProgram && maker.run) cpSync(join(HERE, name), folder, { recursive: true })
  for (const part of ['make', 'build'] as const) {
    for (const command of maker[part](folder)) {
      const { code, said } = await ran(command, { env: { ...maker.env, ...(part === 'make' && { JAVA_TOOL_OPTIONS: '' }) } })
      if (code !== 0) throw new Error(`${part === 'make' ? 'no program could be made of the file' : 'what was made of the file cannot be built'}: ${command.slice(0, 3).join(' ')}\n${said.slice(0, 3000)}`)
    }
  }
}

/** Starts the small program. `onLine` hears each line that it prints. */
export async function startedProgram(name: string, folder: string, env: Record<string, string>, onLine: (line: string) => void): Promise<Made> {
  const maker = MAKERS[name]!
  const { command, env: more = {} } = maker.run!(folder)
  const child = Bun.spawn(command, { cwd: folder, env: { ...REST, ...maker.env, ...more, ...env }, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', timeout: 120_000, killSignal: 'SIGKILL' })
  const wrong = new Response(child.stderr).text()
  let [said, left] = ['', '']
  for await (const part of child.stdout.pipeThrough(new TextDecoderStream())) {
    said += part
    const lines = `${left}${part}`.split(/\r?\n/)
    left = lines.pop()!
    lines.forEach(onLine)
  }
  return { code: await child.exited, said: `${said}${await wrong}` }
}
