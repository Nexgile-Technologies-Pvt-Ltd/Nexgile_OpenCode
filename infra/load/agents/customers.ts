/**
 * Programs of customers beside the load (END-4, #2214): one for each language, with the library as the dry run of a release makes it (docs/agents/publish-libraries.md),
 * installed from its files into an empty project, and one over gRPC, which makes its client out of the file of the Runtime (docs/agents/grpc.md). All day each asks for
 * one refund after the other and hears how it ends, whatever breaks meanwhile. They call one address, and a load balancer behind it leaves out a program that does not
 * answer, as one of a cloud does.
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, connect, createServer, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { Tally } from '../driver/stats.ts'
import type { Installation, Program } from './installation.ts'

const REPOSITORY = resolve(import.meta.dir, '../../..')
const PROGRAMS = join(import.meta.dir, 'customers')
const DOTNET = ['/opt/dotnet/dotnet', 'dotnet'].find((one) => one === 'dotnet' || existsSync(one))!

interface Project {
  /** Of `bun run libraries:publish`. Null: it needs none. */
  library: string | null
  /** In customers/. */
  program: string
  /** Programs that have to be on the machine: they build the package, and run the program. */
  needs: readonly string[]
  /** Makes the project ready, and gives the command that runs it. `file`: the file of the library with this ending. */
  ready(folder: string, file: (ending: RegExp) => string, go: (command: string[]) => Promise<void>): Promise<string[]>
}

export const LANGUAGES: Readonly<Record<string, Project>> = {
  typescript: {
    library: 'npm-runtime', program: 'customer.mjs', needs: ['node', 'npm'],
    async ready(folder, file, go) {
      writeFileSync(join(folder, 'package.json'), '{ "name": "customer", "version": "1.0.0", "private": true, "type": "module" }\n')
      await go(['npm', 'install', '--no-audit', '--no-fund', '--offline', file(/\.tgz$/)])
      return ['node', 'customer.mjs']
    },
  },
  python: {
    library: 'pypi-runtime', program: 'customer.py', needs: ['python3', 'uv'],
    async ready(folder, file, go) {
      await go(['uv', 'venv', '--quiet', '--offline', '.venv'])
      const python = join(folder, '.venv/bin/python')
      await go(['uv', 'pip', 'install', '--quiet', '--offline', '--no-index', '--python', python, file(/\.whl$/)])
      return [python, 'customer.py']
    },
  },
  java: {
    library: 'maven-runtime', program: 'Customer.java', needs: ['mvn', 'javac'],
    async ready(_folder, file, go) {
      const jar = file(/\d\.jar$/)
      await go(['javac', '-cp', jar, '-d', 'classes', 'Customer.java'])
      return ['java', '-Xmx128m', '-cp', [jar, 'classes'].join(delimiter), 'Customer']
    },
  },
  csharp: {
    library: 'nuget-runtime', program: 'Customer.cs', needs: [DOTNET],
    async ready(folder, file, go) {
      const [, version] = /Nexgile\.Runtime\.(.+)\.nupkg$/.exec(file(/\.nupkg$/))!
      writeFileSync(join(folder, 'Customer.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><RollForward>Major</RollForward><Nullable>enable</Nullable><ImplicitUsings>enable</ImplicitUsings></PropertyGroup>
  <ItemGroup><PackageReference Include="Nexgile.Runtime" Version="${version}" /></ItemGroup>
</Project>
`)
      writeFileSync(join(folder, 'NuGet.config'), `<configuration><packageSources><clear /><add key="files" value="${join(file(/\.nupkg$/), '..')}" /></packageSources></configuration>\n`)
      await go([DOTNET, 'build', '-c', 'Release', '-o', 'built', '--nologo', '-v', 'q'])
      return [DOTNET, 'built/Customer.dll']
    },
  },
  grpc: {
    library: null, program: 'customer-grpc.mjs', needs: ['node'],
    // where it lies, because the packages for gRPC are those of this repository
    ready: async () => ['node', join(PROGRAMS, 'customer-grpc.mjs')],
  },
}

/** A program that is not there gives an error, and any answer means that it is there. */
const isThere = (program: string): Promise<boolean> =>
  new Promise((done) => {
    const child = spawn(program, [/dotnet$|^mvn$/.test(program) ? '--info' : '--version'], { stdio: 'ignore' })
    child.on('error', () => done(false))
    child.on('close', () => done(true))
  })

/** The languages that were asked for, such as `typescript,python`. Without a word, all for which this machine has the programs. */
export async function languagesOf(asked: string | undefined): Promise<string[]> {
  if (asked === 'none') return []
  const all = Object.keys(LANGUAGES)
  if (!asked) return (await Promise.all(all.map(async (one) => ((await Promise.all(LANGUAGES[one]!.needs.map(isThere))).every(Boolean) ? [one] : [])))).flat()
  const languages = asked.split(',')
  for (const one of languages) if (!all.includes(one)) throw new Error(`AGENTS_LOAD_LIBRARIES names "${one}", and there are ${all.join(', ')}`)
  return languages
}

/**
 * One address for all programs of the Runtime, as a load balancer of a cloud gives one: it asks each program every second whether it is ready, and gives a new
 * connection to the next one that is. A connection stays where it is, and ends with its program. `to`: the port of a program that it leads to.
 */
export async function openBalancer(
  installation: { programs: ReadonlyArray<Pick<Program, 'address'> & Partial<Program>> },
  to: (program: Pick<Program, 'address'> & Partial<Program>) => number = ({ address }) => Number(new URL(address).port),
): Promise<{ address: string; stop(): Promise<void> }> {
  let [ready, next] = [[] as number[], 0]
  const look = async (): Promise<void> => {
    const answers = installation.programs.map(async (program) => ((await fetch(`${program.address}/health/ready`, { signal: AbortSignal.timeout(900) }).then(({ ok }) => ok, () => false)) ? [to(program)] : []))
    ready = (await Promise.all(answers)).flat()
  }
  await look()
  const timer = setInterval(() => void look(), 1_000)
  const open = new Set<Socket>()
  const server = createServer((from) => {
    const port = ready[next++ % Math.max(1, ready.length)]
    if (port === undefined) return from.destroy()
    const there = connect(port, '127.0.0.1')
    for (const [one, other] of [[from, there], [there, from]] as const) {
      open.add(one)
      one.setNoDelay(true)
      one.on('error', () => {})
      one.on('close', () => (open.delete(one), other.destroy()))
      one.pipe(other)
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    async stop() {
      clearInterval(timer)
      for (const one of open) one.destroy()
      await new Promise((done) => server.close(done))
    },
  }
}

export interface Customers {
  languages: readonly string[]
  /** Lets each come to the end of its last refund. */
  stop(): Promise<Served>
  /** Whatever they do. Nothing of them is left. */
  close(): Promise<void>
}
export interface Served {
  tally: Tally
  /** Invoices of which a library said that the Runtime took them, and those of which it said later that they are paid. */
  taken: Set<string>
  paid: Set<string>
}

/** Builds the packages, makes a project with each, and starts them. */
export async function startCustomers(installation: Installation, { languages, everyMs, log }: { languages: readonly string[]; everyMs: number; log: (line: string) => void }): Promise<Customers> {
  const folder = mkdtempSync(join(tmpdir(), 'agents-customers-'))
  const [served, stop] = [{ tally: new Tally(), taken: new Set<string>(), paid: new Set<string>() } satisfies Served, join(folder, 'stop')]
  if (languages.length === 0) return { languages, stop: async () => served, close: async () => rmSync(folder, { recursive: true, force: true }) }
  const built = join(folder, 'libraries')
  const libraries = languages.flatMap((one) => LANGUAGES[one]!.library ?? [])
  if (libraries.length > 0) await run(['bun', 'run', 'libraries:publish', '--build', '--only', libraries.join(','), '--out', built], REPOSITORY)
  const [balancer, overGrpc] = [await openBalancer(installation), await openBalancer(installation, ({ grpcPort }) => grpcPort!)]
  const { authorization } = installation.headersOf('program') as { authorization: string }
  const begin = async (language: string): Promise<{ end: Promise<void>; child: ChildProcess }> => {
    const [project, home] = [LANGUAGES[language]!, join(folder, language)]
    const files = join(built, project.library ?? '')
    mkdirSync(home)
    copyFileSync(join(PROGRAMS, project.program), join(home, project.program))
    const command = await project.ready(home, (ending) => join(files, readdirSync(files).find((name) => ending.test(name))!), (one) => run(one, home))
    const child = spawn(command[0]!, command.slice(1), {
      cwd: home, stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env, NEXGILE_RUNTIME: (project.library === null ? overGrpc : balancer).address, NEXGILE_ACCESS_KEY: authorization.replace('Bearer ', ''), NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
        CUSTOMER_NAME: `customer-${language}`, CUSTOMER_EVERY_MS: String(everyMs), CUSTOMER_STOP: stop, CUSTOMER_PROTO: join(REPOSITORY, 'sdks/proto/nexgile/runtime/v1/runtime.proto'),
      },
    })
    let [rest, wrong] = ['', '']
    child.stderr.on('data', (some) => (wrong = (wrong + some).slice(-500)))
    child.stdout.on('data', (some) => {
      const lines = (rest += some).split('\n')
      rest = lines.pop()!
      for (const line of lines) hear(served, language, line)
    })
    const end = new Promise<void>((done) => child.on('close', (code) => {
      if (code !== 0) served.tally.add(`${language}: ended with ${code}`, wrong)
      done()
    }))
    return { end, child }
  }
  const begun = await Promise.all(languages.map(begin))
  log(`programs of customers work: ${languages.join(', ')}`)
  return {
    languages,
    async stop() {
      writeFileSync(stop, '')
      await Promise.all(begun.map(({ end }) => end))
      return served
    },
    async close() {
      for (const { child } of begun) child.kill('SIGKILL')
      await Promise.all([balancer.stop(), overGrpc.stop()])
      rmSync(folder, { recursive: true, force: true })
    },
  }
}

/** `taken <invoice>`, `paid <invoice> <refund> <last event>`, or `again <invoice> <what went wrong>`. */
export function hear({ tally, taken, paid }: Served, language: string, line: string): void {
  const [what, invoice = '', refund = '', last = ''] = line.split(' ')
  if (what === 'taken') taken.add(invoice)
  else if (what === 'paid' && /^rf-\d+$/.test(refund) && last === 'run.done') {
    paid.add(invoice)
    tally.add(`${language}: paid`)
  } else tally.add(`${language}: ${what === 'again' ? `again after ${refund.replace(/:$/, '')}` : 'another end'}`, line)
}

function run(command: string[], cwd: string): Promise<void> {
  return new Promise((done, reject) => {
    const child = spawn(command[0]!, command.slice(1), { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' } })
    let said = ''
    for (const from of [child.stdout, child.stderr]) from.on('data', (some) => (said = (said + some).slice(-2_000)))
    child.on('error', reject)
    child.on('close', (code) => (code === 0 ? done() : reject(new Error(`${command.slice(0, 4).join(' ')} ended with ${code}: ${said}`))))
  })
}
