/** The helper process as the app runs it, for the tests of the packed engine: one build, or some questions. */
import { spawn, spawnSync } from 'node:child_process'
import {
  ENGINE_ID, findCodeGraphHost, graphDatabase, hostFlags, nodeRunsEngine, parseHostLine, readGraphManifest,
  type AskRequest, type BuildMessage, type BuildRequest, type ServeMessage,
} from '../index.ts'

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
  return answers.map(answer => (answer?.type === 'answer' && answer.ok ? answer.text : `not answered: ${JSON.stringify(answer)}`))
}
