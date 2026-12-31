/**
 * `bun run test:ready-code [curl] [powershell] [python] [typescript] [java] [csharp] [--only <words>] [--keep] [--at <how many at once>]`: every example of ready
 * code (TLK-3, `packages/agent-spec/src/program-code`) against the real program of `agents:dev` (`world.ts`), as the page gives it: nobody changes a sign of
 * it. Each one goes into a folder of its own, with an access key that can do what the page says that the example needs, and nothing else. What
 * comes out is looked at, and what has arrived in the run. A language that is not on this machine is named, and then the answer is a no.
 */
import { cpSync, existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { CODE_WAYS, type CodeFacts, type CodeLanguage, type CodeWay, type CodeWish, jsonOf, MCP_KITS, readyCode, type Tree, treeOf } from '@nexgile/agent-spec/program-code'
import { built, CLIENTS, DOTNET, DOTNET_QUIET, javaFiles, REST } from './hands.ts'
import { type Fault, madeUpAuthority, startLine, startProxy } from './line.ts'
import { type Receiver, startReceiver } from './receiver.ts'
import { type ClientsWorld, startWorld } from './world.ts'

/** The two shells of cURL count as two languages here. */
const RUNS = ['curl', 'powershell', 'python', 'typescript', 'java', 'csharp'] as const
type Run = (typeof RUNS)[number]
const FOLDER = resolve(import.meta.dir, '../../infra/.data/ready-code')
const ROOT = resolve(import.meta.dir, '../..')
/** Where the kits of MCP lie, from their registries. */
const KITS = join(FOLDER, 'kits')

interface Case {
  kind: 'workflow' | 'agent'
  package: string
  name: string
  /** What stands in the output, in every language. */
  shows: Partial<Record<CodeWay, RegExp>>
  wish?: (unique: string, world: ClientsWorld) => Partial<CodeWish> | Promise<Partial<CodeWish>>
}
const CASES: Case[] = [
  // a letter and an invoice of its own for each: a case that had its run under another key is not started again
  {
    kind: 'workflow', package: 'refund', name: 'refund',
    wish: async (unique, world) => ({ values: { letterId: `letter-${unique}`, customerId: 'cus-1001', letter: `The chairs of the invoice ${await world.newInvoice('2.00')} came broken. Please pay me my money back.` } }),
    shows: { stream: /run\.done/, wait: /inv-/, told: /inv-|callsWebhook/, a2a: /inv-/, mcp: /inv-/ },
  },
  { kind: 'workflow', package: 'client-files', name: 'claim', shows: { file: /letter/, stream: /run\.done/, told: /letter|callsWebhook/, a2a: /completed|COMPLETED/, mcp: /done/ } },
  { kind: 'workflow', package: 'ready-code', name: 'letter', shows: { answer: /completed|COMPLETED/, mcp: /working/ } },
  { kind: 'workflow', package: 'ready-code', name: 'order', shows: { wait: /special/, a2a: /special/, mcp: /special/ } },
  {
    kind: 'workflow', package: 'ready-code', name: 'nothing', shows: { wait: /./, a2a: /completed|COMPLETED/, mcp: /done/ },
  },
  // what a person types must not end a text of any language
  {
    kind: 'workflow', package: 'ready-code', name: 'twice', wish: () => ({ values: { word: 'Größe „Ü“ 😀 "it\'s" $HOME `id` \\u0041 %d ${x} {0}' } }),
    shows: { wait: /ready-code: Gr/, mcp: /ready-code: Gr/ },
  },
  {
    kind: 'agent', package: 'helpdesk', name: 'refunds', wish: () => ({ text: 'Is inv-1011 paid?', reply: 'And what is "it\'s" total?' }),
    shows: { stream: /inv-1011/, wait: /inv-1011/, told: /inv-1011|TASK_STATE/, file: /./, answer: /inv-1011/, a2a: /inv-1011/, mcp: /inv-1011/ },
  },
]

const { values: flags, positionals } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true, options: { only: { type: 'string' }, keep: { type: 'boolean' }, at: { type: 'string', default: '4' }, verbose: { type: 'boolean' } } })

const freePort = async (): Promise<number> => {
  const server = createServer()
  const port = await new Promise<number>((done) => server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)))
  await new Promise((done) => server.close(done))
  return port
}

/** What each language needs besides the example, as somebody has it who did what the page says. Null: it is there. */
const PREPARES: Record<Run, () => string | null> = {
  curl: () => built([['curl', '--version']]),
  powershell() {
    // `curl.exe` is what the example says, because in the old PowerShell `curl` is another command
    mkdirSync(join(KITS, 'bin'), { recursive: true })
    if (!existsSync(join(KITS, 'bin/curl.exe'))) symlinkSync(Bun.which('curl')!, join(KITS, 'bin/curl.exe'))
    return built([[PWSH, '-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major']])
  },
  python: () => (existsSync(PYTHON) ? null : built([['python3', '-m', 'venv', join(KITS, 'python')], [PYTHON, '-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', `mcp==${MCP_KITS.python.version}`]])),
  typescript: () => built([['node', join(ROOT, 'node_modules/typescript/bin/tsc'), '-p', `${CLIENTS}/typescript`]]),
  java() {
    if (!existsSync(join(KITS, 'java'))) {
      mkdirSync(join(KITS, 'java-pom'), { recursive: true })
      const [group, name] = MCP_KITS.java.name.split(':')
      writeFileSync(join(KITS, 'java-pom/pom.xml'), `<project><modelVersion>4.0.0</modelVersion><groupId>x</groupId><artifactId>x</artifactId><version>1</version><dependencies><dependency><groupId>${group}</groupId><artifactId>${name}</artifactId><version>${MCP_KITS.java.version}</version></dependency></dependencies></project>`)
      const failed = built([['mvn', '-q', '-B', '-f', join(KITS, 'java-pom/pom.xml'), ...(process.env.MAVEN_SETTINGS ? ['-s', process.env.MAVEN_SETTINGS] : []), 'dependency:copy-dependencies', `-DoutputDirectory=${join(KITS, 'java')}`]])
      if (failed !== null) return failed
    }
    return built([['javac', '--release', '17', '-d', `${CLIENTS}/java/target/classes-ready`, ...javaFiles('main')]])
  },
  csharp() {
    const failed = built([[DOTNET, 'build', '-v', 'q', '--nologo', `${CLIENTS}/csharp/src/Nexgile.Runtime.csproj`]], DOTNET_QUIET)
    if (failed !== null) return failed
    // restored once, and copied for each example
    for (const sdk of ['console', 'web'] as const) {
      const folder = join(KITS, `csharp-${sdk}`)
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'Example.csproj'), `<Project Sdk="Microsoft.NET.Sdk${sdk === 'web' ? '.Web' : ''}"><PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net8.0</TargetFramework><RollForward>Major</RollForward><Nullable>enable</Nullable><ImplicitUsings>enable</ImplicitUsings><TreatWarningsAsErrors>true</TreatWarningsAsErrors></PropertyGroup><ItemGroup><Reference Include="Nexgile.Runtime"><HintPath>${CLIENTS}/csharp/src/bin/Debug/net8.0/Nexgile.Runtime.dll</HintPath></Reference>${sdk === 'web' ? '' : `<PackageReference Include="${MCP_KITS.csharp.name}" Version="${MCP_KITS.csharp.version}" />`}</ItemGroup></Project>`)
      const wrong = built([[DOTNET, 'restore', '-v', 'q', '--nologo', folder]], DOTNET_QUIET)
      if (wrong !== null) return wrong
    }
    return null
  },
}
const PWSH = process.env.PWSH ?? 'pwsh'
const PYTHON = join(KITS, 'python/bin/python')

/** Writes the example into its folder, and says how it is run. */
function placed(run: Run, way: CodeWay, folder: string, code: { text: string; file: string | null }): { command: string[]; build?: string[]; env?: Record<string, string> } {
  mkdirSync(folder, { recursive: true })
  const file = code.file ?? (run === 'powershell' ? 'example.ps1' : 'example.sh')
  writeFileSync(join(folder, file), code.text)
  switch (run) {
    case 'curl': return { command: ['sh', file] }
    // a console gives each line on its own to the shell, and an error does not end it
    case 'powershell': return { command: [PWSH, '-NoProfile', '-File', file], env: { PATH: `${join(KITS, 'bin')}:${process.env.PATH}` } }
    case 'python': return { command: [PYTHON, '-X', 'dev', '-W', 'error::ResourceWarning', file], env: { PYTHONPATH: `${CLIENTS}/python/src` } }
    case 'typescript': {
      for (const [name, at] of [['@nexgile/runtime', `${CLIENTS}/typescript`], ['@modelcontextprotocol/client', join(ROOT, 'node_modules/@modelcontextprotocol/client')]] as const) {
        const place = join(folder, 'node_modules', name)
        mkdirSync(resolve(place, '..'), { recursive: true })
        symlinkSync(at, place)
      }
      return { command: ['node', file] }
    }
    case 'java': return { command: ['java', '-cp', `${CLIENTS}/java/target/classes-ready:${join(KITS, 'java')}/*`, file] }
    case 'csharp': {
      cpSync(join(KITS, way === 'told' ? 'csharp-web' : 'csharp-console'), folder, { recursive: true })
      return { build: [DOTNET, 'build', '--no-restore', '-v', 'q', '--nologo'], command: [DOTNET, 'bin/Debug/net8.0/Example.dll'], env: DOTNET_QUIET }
    }
  }
}

async function started(command: string[], cwd: string, env: Record<string, string>): Promise<{ code: number; said: string }> {
  const child = Bun.spawn(command, { cwd, env, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', timeout: 60_000, killSignal: 'SIGKILL' })
  const [out, wrong, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return { code, said: `${out}${wrong}`.replaceAll('\r\n', '\n') }
}

interface Place { world: ClientsWorld; receiver: Receiver }
/** The example after somebody has taken the remark signs away: what can be left out stands there now. */
const withoutRemarks = (text: string): string => {
  let isRemark = false
  return text.split('\n').flatMap((line) => {
    const [, space, words] = /^(\s*)(?:#|\/\/) ?(.*)$/.exec(line) ?? []
    if (words === undefined) isRemark = false
    else if (words === 'Optional:') return (isRemark = true), []
    return isRemark ? [`${space}${words}`] : [line]
  }).join('\n')
}
const withAll = (tree: Tree): Tree =>
  tree.is === 'object' ? { is: 'object', fields: tree.fields.map((one) => ({ ...one, isRemark: false, value: withAll(one.value) })) } : tree.is === 'list' ? { is: 'list', items: tree.items.map(withAll) } : tree
interface How {
  env?: Record<string, string>
  /** Where the Runtime is for this one. */
  address?: string
  isFull?: boolean
}
/** Null: it did what it should. Otherwise what is wrong. */
async function tryOne({ world, receiver }: Place, run: Run, one: Case, way: CodeWay, { env = {}, address, isFull = false }: How = {}): Promise<string | null> {
  const language: CodeLanguage = run === 'powershell' ? 'curl' : run
  // who may talk with the agent is another person than who answers the question
  const maker = one.kind === 'agent' ? 'owner@acme.test' : 'admin@acme.test'
  const facts = { area: 'finance', ...(await world.as(maker, 'GET', `finance/ready-code?kind=${one.kind}&package=${one.package}&name=${one.name}`)) } as CodeFacts
  const unique = crypto.randomUUID().slice(0, 12)
  const at = address === undefined ? facts : (JSON.parse(JSON.stringify(facts).replaceAll(facts.address, address)) as CodeFacts)
  const wish: CodeWish = { way, language, shell: run === 'powershell' ? 'powershell' : 'sh', hook: `${receiver.address}/${unique}`, ...(await one.wish?.(unique, world)) }
  const code = readyCode(at, wish)
  if (code.kind === 'cannot') return `there is no example: ${code.why}`

  const program = { package: one.package, kind: one.kind, name: one.name, may: code.needs }
  const { id, key } = await world.as(maker, 'POST', 'finance/access-keys', { name: `${one.name} ${way} ${unique}`, role: 'program', endsAt: new Date(Date.now() + 86_400_000).toISOString(), program })
  const folder = join(FOLDER, 'runs', `${run}-${one.name}-${way}-${unique}`)
  const { command, build, env: more = {} } = placed(run, way, folder, isFull ? { ...code, text: withoutRemarks(code.text) } : code)
  const port = await freePort()
  // with cURL nobody listens, and a host that takes nothing is called less and less
  if (code.listens) receiver.passOn(`/${unique}`, port)
  const all = { ...REST, ...more, ...env, NEXGILE_ACCESS_KEY: key, NEXGILE_WEBHOOK_SECRET: world.hostSecret, PORT: String(port) }
  if (build) {
    const { code: ended, said } = await started(build, folder, all)
    if (ended !== 0) return `it was not built: ${said.slice(-1200)}`
  }
  const { code: ended, said } = await started(command, folder, all)
  receiver.passNoMore(`/${unique}`)
  const wrong = (why: string): string => `${why}, and it prints\n${said.replaceAll(key, '…').slice(-1500)}\n      ${folder}`
  if (ended !== 0) return wrong(`it ends with ${ended}`)
  if (!one.shows[way]!.test(said)) return wrong(`nothing in it is ${one.shows[way]}`)
  if (/"error":\{/.test(said)) return wrong('it was refused')
  if (said.includes(key)) return wrong('it shows the key')

  if (way === 'told') {
    const isIt = ({ path, body }: { path: string; body: string }): boolean => path === `/${unique}` && /run\.done|TASK_STATE_COMPLETED/.test(body)
    for (let tries = 0; !receiver.calls.some(isIt); tries++) {
      if (tries === 100) return wrong('nobody has called it back')
      await Bun.sleep(100)
    }
  }
  if (one.kind === 'workflow') {
    const last = await world.lastRunOf(id)
    if (last === null) return wrong('no run has begun')
    const { tree: shown } = treeOf(at.input!, { ...(wish.values && { values: wish.values }), withFile: way === 'file' })
    const tree = isFull ? withAll(shown) : shown
    const events = (await world.as('admin@acme.test', 'GET', `finance/runs/${last}/events?limit=5`)) as { events: Array<{ event: { type: string; input?: unknown } }> }
    const got = events.events.find(({ event }) => event.type === 'run.started')?.event.input
    // a file has another number each time
    const same = (value: unknown): string => JSON.stringify(sorted(value)).replace(/"file-[^"]+"/g, '"file"')
    if (same(got) !== same(jsonOf(tree, () => 'file-x'))) return wrong(`another input has arrived: ${same(got).slice(0, 700)} and not ${same(jsonOf(tree, () => 'file-x')).slice(0, 700)}`)
  }
  rmSync(folder, { recursive: true, force: true })
  return null
}
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(sorted) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([one], [other]) => (one < other ? -1 : 1)).map(([name, inner]) => [name, sorted(inner)])) : value

/** The same example where the company has a proxy, and a Runtime with a certificate of its own: with the settings that the guide names, and no change of the program. */
async function tryBehindProxy(place: Place, run: Run): Promise<string | null> {
  const authority = madeUpAuthority()
  const line = await startLine(place.world.address, [] as Fault[], authority)
  // the settings of the Java machine have no place for a name and a password: there the program says `.proxy(…)`, as the guide shows it
  const proxy = await startProxy(run === 'java' ? null : 'clerk', 'secret-1')
  const over = proxy.address.replace('http://', 'http://clerk:secret-1@')
  const ca = join(FOLDER, `ca-${run}.pem`)
  writeFileSync(ca, authority.ca)
  const store = join(FOLDER, `ca-${run}.p12`)
  const env: Record<Run, () => Record<string, string>> = {
    curl: () => ({ HTTPS_PROXY: over, CURL_CA_BUNDLE: ca }), powershell: () => ({ HTTPS_PROXY: over, CURL_CA_BUNDLE: ca }), python: () => ({ HTTPS_PROXY: over, SSL_CERT_FILE: ca }),
    typescript: () => ({ HTTPS_PROXY: over, NODE_USE_ENV_PROXY: '1', NODE_EXTRA_CA_CERTS: ca }), csharp: () => ({ HTTPS_PROXY: over, SSL_CERT_FILE: ca }),
    java() {
      rmSync(store, { force: true })
      built([['keytool', '-importcert', '-noprompt', '-alias', 'company', '-file', ca, '-keystore', store, '-storetype', 'PKCS12', '-storepass', 'changeit']])
      const { hostname, port } = new URL(proxy.address)
      return { JAVA_TOOL_OPTIONS: `-Djavax.net.ssl.trustStore=${store} -Djavax.net.ssl.trustStorePassword=changeit -Dhttps.proxyHost=${hostname} -Dhttps.proxyPort=${port} -Dhttp.nonProxyHosts= ` }
    },
  }
  try {
    const wrong = await tryOne(place, run, CASES.find(({ name }) => name === 'twice')!, 'wait', { env: env[run](), address: line.address })
    return wrong ?? (proxy.went.length > 0 ? null : 'it went past the proxy')
  } finally {
    await Promise.all([line.end().catch(() => {}), proxy.end()])
  }
}

const runs = positionals.length > 0 ? positionals : [...RUNS]
const unknown = runs.filter((one) => !(RUNS as readonly string[]).includes(one))
if (unknown.length > 0) {
  console.error(`${unknown.join(', ')}: there are ${RUNS.join(', ')}`)
  process.exit(2)
}
rmSync(join(FOLDER, 'runs'), { recursive: true, force: true })
mkdirSync(KITS, { recursive: true })
const world = await startWorld(console.log, flags.keep)
const receiver = startReceiver(world)
const count = { passed: 0, failed: 0 }
try {
  const left: Array<{ name: string; go: () => Promise<string | null> }> = []
  for (const run of runs as Run[]) {
    const missing = ((): string | null => {
      try {
        return PREPARES[run]()
      } catch (error) {
        return `it is not on this machine: ${(error as Error).message}`
      }
    })()
    if (missing !== null) {
      count.failed += 1
      console.log(`  ✗ ${run}: ${missing}`)
      continue
    }
    for (const one of CASES) for (const way of CODE_WAYS) if (one.shows[way]) left.push({ name: `${run}: ${one.name}, ${way}`, go: () => tryOne({ world, receiver }, run, one, way) })
    if (run !== 'curl' && run !== 'powershell') {
      const order = CASES.find(({ name }) => name === 'order')!
      for (const way of ['wait', 'a2a', 'mcp'] as const) left.push({ name: `${run}: order, ${way}, with all that can be left out`, go: () => tryOne({ world, receiver }, run, order, way, { isFull: true }) })
    }
    left.push({ name: `${run}: behind a proxy, with a certificate of the company`, go: () => tryBehindProxy({ world, receiver }, run) })
  }
  const wanted = left.filter(({ name }) => flags.only === undefined || flags.only.split(',').some((word) => name.includes(word)))
  console.log(`${wanted.length} examples`)
  await Promise.all(Array.from({ length: Number(flags.at) }, async () => {
    for (let one; (one = wanted.shift()) !== undefined; ) {
      const since = performance.now()
      const wrong = await one.go().catch((error: unknown) => String((error as Error).stack ?? error).slice(0, 800))
      count[wrong === null ? 'passed' : 'failed'] += 1
      if (wrong !== null || flags.verbose) console.log(`  ${wrong === null ? '✓' : '✗'} ${one.name} (${Math.round(performance.now() - since)} ms)${wrong === null ? '' : `\n      ${wrong}`}`)
    }
  }))
} finally {
  await receiver.end()
  await world.end(flags.keep)
}
console.log(`${count.passed} passed, ${count.failed} failed`)
process.exit(count.failed > 0 ? 1 : 0)
