/** The programs that the list of tests runs: in each language its hand, which does with the library what a step says, and its examples (`run.ts`). */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { delimiter, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import type { ClientsWorld } from './world.ts'

export const CLIENTS = resolve(import.meta.dir, '../../sdks/clients')
export type Values = Record<string, unknown>

export interface Language {
  /** What has to be there before, and what brings it. */
  build?: string[][]
  hand: string[]
  /** Its example programs, by what they show. */
  examples?: { build?: string[][]; names?: Example[]; run: (name: Example) => string[]; env?: Record<string, string> }
  env?: Record<string, string>
}
export type Example = 'refund' | 'helpdesk' | 'more' | 'remember' | 'guard'
export const DOTNET = [process.env.DOTNET_ROOT && `${process.env.DOTNET_ROOT}/dotnet`, '/opt/dotnet/dotnet'].find((one) => one && existsSync(one)) ?? 'dotnet'
const python = (...more: string[]): Language => ({ hand: [process.env.PYTHON ?? 'python3', '-I', '-X', 'dev', '-W', 'error', `${CLIENTS}/python/tests/hand.py`, ...more] })
const pythonExamples = (file: (name: Example) => string): NonNullable<Language['examples']> => ({ run: (name) => [process.env.PYTHON ?? 'python3', '-B', '-X', 'dev', '-W', 'error', `${CLIENTS}/python/examples/${file(name)}.py`], env: { PYTHONPATH: `${CLIENTS}/python/src` } })
export const javaFiles = (part: 'main' | 'test'): string[] => [...new Bun.Glob('**/*.java').scanSync({ cwd: `${CLIENTS}/java/src/${part}`, absolute: true })]
export const DOTNET_QUIET = { DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1' }
export const CLASS: Record<Example, string> = { refund: 'Refund', helpdesk: 'HelpDesk', more: 'More', remember: 'Remember', guard: 'AskBefore' }
export const LANGUAGES: Record<string, Language> = {
  python: { ...python(), examples: pythonExamples((name) => name) },
  'python-async': { ...python('--async'), examples: { names: ['refund', 'remember'], ...pythonExamples((name) => `${name}_async`) } },
  typescript: { build: [[process.execPath, 'build', `${CLIENTS}/typescript/tests/hand.ts`, '--target=node', `--outfile=${CLIENTS}/typescript/out/hand.mjs`]], hand: ['node', `${CLIENTS}/typescript/out/hand.mjs`],
    // as somebody has it who has installed the package
    examples: { build: [['node', resolve(CLIENTS, '../../node_modules/typescript/bin/tsc'), '-p', `${CLIENTS}/typescript`]], run: (name) => ['node', `${CLIENTS}/typescript/examples/${name}.mjs`] } },
  'typescript-bun': { hand: [process.execPath, '--no-env-file', `${CLIENTS}/typescript/tests/hand.ts`] },
  // without Maven, so that nothing has to be fetched
  java: { build: [['javac', '--release', '17', '-Xlint:all,-serial', '-Werror', '-d', `${CLIENTS}/java/target/hand`, ...javaFiles('main'), ...javaFiles('test')]], hand: ['java', '-cp', `${CLIENTS}/java/target/hand`, 'com.nexgile.runtime.Hand'],
    examples: { build: [['javac', '--release', '17', '-Xlint:all', '-Werror', '-cp', `${CLIENTS}/java/target/hand`, '-d', `${CLIENTS}/java/target/examples`, ...Object.values(CLASS).map((name) => `${CLIENTS}/java/examples/${name}.java`)]], run: (name) => ['java', '-cp', [`${CLIENTS}/java/target/hand`, `${CLIENTS}/java/target/examples`].join(delimiter), CLASS[name]] } },
  csharp: { build: [[DOTNET, 'build', '-v', 'q', '--nologo', `${CLIENTS}/csharp/tests/Hand.csproj`]], hand: [DOTNET, `${CLIENTS}/csharp/tests/bin/Debug/net8.0/Hand.dll`], env: DOTNET_QUIET,
    examples: { run: (name) => [DOTNET, 'run', '-v', 'q', '--project', `${CLIENTS}/csharp/examples/Examples.csproj`, name], env: DOTNET_QUIET } },
}

export interface Answer { n: number; gives?: unknown; fails?: Values }
export interface Hand {
  ask(what: string, values: Values, known?: (n: number) => void): Promise<Answer>
  end(): void
}
/** No proxy or setting of this machine stands between the libraries and what is tried here. */
export const REST = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^((https?|all|no)_proxy|_?JAVA_(TOOL_)?OPTIONS)$/i.test(name))) as Record<string, string>

export function startHand({ hand, env = {} }: Language, more: Record<string, string>): Hand {
  const child = spawn(hand[0]!, hand.slice(1), { stdio: ['pipe', 'pipe', 'inherit'], env: { ...REST, ...env, ...more } })
  const waits = new Map<number, (answer: Answer) => void>()
  let [last, isOver] = [0, false]
  const gone = (why: string): void => {
    isOver = true
    for (const [n, done] of waits) done({ n, fails: { kind: 'NoHand', message: why } })
    waits.clear()
  }
  child.on('error', (error) => gone(String(error)))
  child.on('exit', (code) => gone(`the hand has ended with ${code}`))
  child.stdin.on('error', () => {})
  createInterface({ input: child.stdout }).on('line', (line) => {
    const answer = JSON.parse(line) as Answer
    waits.get(answer.n)?.(answer)
    waits.delete(answer.n)
  })
  return {
    ask: (what, values, known) => new Promise((done) => {
      const n = ++last
      known?.(n)
      if (isOver) return done({ n, fails: { kind: 'NoHand', message: 'the hand has ended' } })
      waits.set(n, done)
      child.stdin.write(`${JSON.stringify({ n, do: what, with: values })}\n`)
    }),
    end: () => child.stdin.end(),
  }
}

/** Null: all of it was built. */
export function built(commands: string[][] = [], env: Record<string, string> = {}): string | null {
  for (const command of commands) {
    const { success, stdout, stderr } = Bun.spawnSync(command, { env: { ...process.env, ...env }, stdout: 'pipe', stderr: 'pipe' })
    if (!success) return `it was not built, so nothing of it ran: ${command.slice(0, 2).join(' ')}\n${`${stdout.toString()}${stderr.toString()}`.slice(0, 3000)}`
  }
  return null
}

/** What stands in the end of what an example prints. */
const PRINTS: Record<Example, RegExp> = {
  // the same letter in every language, so only the first one books it
  refund: /^run\.started\n[\s\S]*\nrun\.done\n.*inv-1001/,
  helpdesk: /inv-1011 over 500[\s\S]* completed[\s\S]*It asks for a yes: ?.*book-refund[\s\S]*Nothing was booked/,
  guard: /^changed .*\[person 1 \w+\].*\nask_a_person [\s\S]*More than 1,000 EUR\.[\s\S]*\nchanged [\s\S]*\[person 1 \w+\][\s\S]*\nchanged Dear Kim Schneider, your money is on its way\.\nYou wrote: My name is Kim Schneider, IBAN AT611904300234573201\. Where is my money\?\n$/,
  more: /input_wrong[\s\S]*customerId[\s\S]*file-[\s\S]* ready\n[\s\S]*Nothing more for a second\n401\n$/,
  // a second time it stands there, after the correction it has changed, and another language may correct it at this moment
  remember: /^(kept|known|changed)\n[\s\S]*(30|14) days to pay from CRM\n/,
}
export async function runExample({ examples }: Language, name: Example, world: ClientsWorld): Promise<string | null> {
  const command = examples!.run(name)
  const key = name === 'helpdesk' ? await world.tokenOf('member@acme.test') : world.keys[name === 'remember' ? 'memory' : name === 'guard' ? 'guard' : 'caller']
  const child = Bun.spawn(command, { env: { ...REST, ...examples!.env, NEXGILE_RUNTIME: world.address, NEXGILE_ACCESS_KEY: key }, stdout: 'pipe', stderr: 'pipe', timeout: 60_000 })
  const [said, wrong, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  return code === 0 && PRINTS[name].test(said.replaceAll('\r\n', '\n')) ? null : `it ends with ${code} and prints\n${`${said}${wrong}`.replaceAll(key, '…').slice(-1500)}`
}
