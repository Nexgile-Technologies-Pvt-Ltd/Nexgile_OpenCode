/** The helper process as the app runs it, for the tests of the packed engine: one build, or some questions. */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import { expect } from 'bun:test'
import {
  ENGINE_ID, findCodeGraphHost, graphDatabase, hostFlags, nodeRunsEngine, parseHostLine, readGraphManifest,
  type AskRequest, type BuildMessage, type BuildRequest, type PackMessage, type ServeMessage, type UsesArguments,
} from '../index.ts'
import { openPortableGraph } from '../portable.ts'

export const host = findCodeGraphHost([import.meta.dir])!
const nodeVersion = spawnSync('node', ['-p', 'process.versions.bun ? "" : process.version'], { encoding: 'utf8' }).stdout?.trim() ?? ''
export const hasNode = nodeRunsEngine(nodeVersion)

export function build(request: Partial<BuildRequest> & { root: string; store: string }): { messages: BuildMessage[]; last: BuildMessage; status: number | null } {
  const run = spawnSync('node', [...hostFlags(512), host, 'build', JSON.stringify({ engineId: ENGINE_ID, env: { NXGRAPH_PARSE_WORKERS: '1' }, ...request })], { encoding: 'utf8', timeout: 60_000 })
  const messages = run.stdout.split('\n').map(line => parseHostLine<BuildMessage>(line)).filter(message => message !== null)
  if (!messages.length) throw new Error(run.stderr)
  return { messages, last: messages.at(-1)!, status: run.status }
}

export async function ask(store: string, view: string, questions: Array<[AskRequest['tool'], Record<string, unknown>]>): Promise<string[]> {
  const database = graphDatabase(store, readGraphManifest(store)!)
  const child = spawn('node', [...hostFlags(512), host, 'serve'], { stdio: ['pipe', 'pipe', 'inherit'] })
  let out = ''
  child.stdout.on('data', chunk => { out += chunk })
  questions.forEach(([tool, args], index) => child.stdin.write(`${JSON.stringify({ id: index, database, view, tool, args })}\n`))
  child.stdin.end()
  await new Promise(done => child.once('close', done))
  const answers = out.split('\n').map(line => parseHostLine<ServeMessage>(line)).filter(message => message?.type === 'answer')
    .map(answer => (answer?.type === 'answer' && answer.ok ? answer.text : `not answered: ${JSON.stringify(answer)}`))
  // Whatever a test asks of `uses`, the portable form of the graph answers the same
  questions.forEach(([tool, args], index) => {
    if (tool === 'uses') expect(portableUses(store, view, args)).toEqual(JSON.parse(answers[index]!))
  })
  return answers
}

/** Writes the portable form of a store's graph and gives its bytes. */
export function pack(store: string, hidden: string[] = []): Buffer {
  const [out, list] = [join(store, 'portable.db'), join(store, 'hidden.json')]
  writeFileSync(list, JSON.stringify(hidden))
  const run = spawnSync('node', [...hostFlags(512), host, 'pack', JSON.stringify({ database: graphDatabase(store, readGraphManifest(store)!), out, hidden: list })], { encoding: 'utf8', timeout: 60_000 })
  const last = parseHostLine<PackMessage>(run.stdout.trim().split('\n').at(-1)!)
  if (last?.type !== 'done') throw new Error(run.stderr || run.stdout)
  const bytes = readFileSync(out)
  expect(last).toMatchObject({ version: 1, bytes: bytes.length })
  rmSync(out)
  return bytes
}

const packed = new Map<string, { bytes: Buffer; files: string[] }>()

function portableUses(store: string, view: string, { hidden, ...args }: Record<string, unknown>): unknown {
  const { file } = readGraphManifest(store)!
  const key = JSON.stringify([store, file, hidden ?? []])
  if (!packed.has(key)) {
    const graph = new Database(graphDatabase(store, { file }), { readonly: true })
    const all = graph.query('SELECT path FROM files ORDER BY path').all().map(row => (row as { path: string }).path)
    graph.close()
    packed.set(key, { bytes: pack(store, all.filter((_, index) => (hidden as number[] | undefined)?.includes(index))), files: all })
  }
  const db = Database.deserialize(packed.get(key)!.bytes)
  const textOf = (path: string) => (existsSync(join(view, path)) ? readFileSync(join(view, path), 'utf8') : null)
  return openPortableGraph(db).usesOf(args as unknown as UsesArguments, textOf)
}
