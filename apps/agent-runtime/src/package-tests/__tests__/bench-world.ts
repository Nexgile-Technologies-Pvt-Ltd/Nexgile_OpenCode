/** Everything around the tests of a package: the made-up systems, a model with a script, a database, and a program that is told so. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { DEV_LEDGERLY, startFakeBusiness, type FakeBusiness } from '../../../../../infra/dev/fake-business.ts'
import type { Off } from '../../__tests__/all-parts.ts'
import { DEVELOPMENT } from '../../__tests__/sound-settings.ts'
import { createInstallation, type TestInstallation } from '../../__tests__/test-program.ts'
import { jsonLog } from '../../log.ts'
import type { Settings } from '../../settings.ts'
import { ProgramBench, type ProgramBenchOptions } from '../bench.ts'
import { type ScriptedModelServer, startScriptedModel } from './scripted-model.ts'

const EXAMPLES = join(import.meta.dir, '../../../../../packages/agent-runtime/examples')

export type FileChange = [file: string, from: string, to: string]

/** The files of a package of `packages/agent-runtime/examples`, changed for a test: `[in this file, this text, becomes this]`. */
export function filesWith(name: string, ...changes: FileChange[]): Map<string, Uint8Array> {
  const folder = join(EXAMPLES, name)
  const files = new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, file)))]))
  for (const [file, from, to] of changes) {
    const text = new TextDecoder().decode(files.get(file))
    if (!text.includes(from)) throw new Error(`${file} has no ${JSON.stringify(from)}`)
    files.set(file, new TextEncoder().encode(text.replace(from, to)))
  }
  return files
}

/** The same as the package that they make. */
export function exampleWith(name: string, ...changes: FileChange[]): AgentPackage {
  const read = readPackage(filesWith(name, ...changes))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}

export interface BenchWorld {
  systems: FakeBusiness
  model: ScriptedModelServer
  installation: TestInstallation
  /** `change`: of the settings as text. */
  settings(change?: (text: string) => string, off?: Off): Settings
  /** One at a time: a process has one engine. */
  bench(options?: ProgramBenchOptions, settings?: Settings): ProgramBench
  /** How many worlds are open at the made-up systems. */
  worldsOpen(): Promise<number>
  stop(): Promise<void>
}

export async function startBenchWorld(): Promise<BenchWorld> {
  const [systems, installation] = await Promise.all([startFakeBusiness({ port: 0 }), createInstallation((text) => text, DEVELOPMENT)])
  const model = startScriptedModel()
  installation.env.LEDGERLY_KEY = DEV_LEDGERLY.apiKeys.clerk
  const made = (name: string) => `{ connection: own, model: ${name}, prices: { input: "1.00", output: "2.00" } }`
  const more = `    connections:
      ledgerly:
        kind: http
        settings: { url: "${systems.urls.ledgerly}", sign_in: { header: X-Api-Key } }
        secret: { env: LEDGERLY_KEY }
        test: { worlds: "${systems.url}/_dev/worlds", system: ledgerly }
models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    development: { main: ${made('made-up-1')}, reserve: ${made('made-up-2')} }
network: { noProxy: [127.0.0.1] }
`
  const world: BenchWorld = {
    systems,
    model,
    installation,
    settings: (change = (text) => text, off) => installation.settings((text) => change(text + more), off),
    bench: (options = {}, settings = world.settings()) =>
      new ProgramBench(settings, { env: installation.env, log: jsonLog((line) => installation.lines.push(JSON.parse(line) as (typeof installation.lines)[number])), rooms: 30, waitForDatabaseMs: 0, ...options }),
    worldsOpen: async () => ((await (await fetch(`${systems.url}/_dev/worlds`)).json()) as { worlds: unknown[] }).worlds.length,
    stop: async () => void (await Promise.all([installation.drop(), systems.stop(), model.stop()])),
  }
  return world
}
