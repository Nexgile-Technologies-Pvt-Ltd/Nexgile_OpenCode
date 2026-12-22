/**
 * The packed engine through its helper process, as the app runs it: the package is the one engine.json describes, a
 * graph is built, updated and read, and a build ends itself at its limits without touching the finished graph. These
 * tests are what an engine update has to pass (scripts/vendor-code-graph.ts), so they use the engine's real answers.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  ENGINE, ENGINE_ID, findCodeGraphHost, graphDatabase, hostFlags, nodeRunsEngine, parseHostLine, readGraphManifest, removeAbandonedWork, WORK_FOLDER,
  type BuildMessage, type BuildRequest, type CodeGraphTool, type ServeMessage,
} from '../index.ts'

const PACKAGE = resolve(import.meta.dir, '..', '..')
const host = findCodeGraphHost([import.meta.dir])!
const nodeVersion = spawnSync('node', ['-p', 'process.versions.bun ? "" : process.version'], { encoding: 'utf8' }).stdout?.trim() ?? ''
const hasNode = nodeRunsEngine(nodeVersion)

function build(request: Partial<BuildRequest> & { root: string; store: string }): { messages: BuildMessage[]; last: BuildMessage; status: number | null } {
  const run = spawnSync('node', [...hostFlags(512), host, 'build', JSON.stringify({ engineId: ENGINE_ID, env: { NXGRAPH_PARSE_WORKERS: '1' }, ...request })], { encoding: 'utf8', timeout: 60_000 })
  const messages = run.stdout.split('\n').map(line => parseHostLine<BuildMessage>(line)).filter(message => message !== null)
  if (!messages.length) throw new Error(run.stderr)
  return { messages, last: messages.at(-1)!, status: run.status }
}

async function ask(store: string, view: string, questions: Array<[CodeGraphTool, Record<string, unknown>]>): Promise<string[]> {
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

describe('the packed engine', () => {
  it('is the file engine.json and package.json name', () => {
    const file = readFileSync(join(PACKAGE, ENGINE.file))
    expect(createHash('sha256').update(file).digest('hex')).toBe(ENGINE.sha256)
    expect(file.length).toBe(ENGINE.bytes)
    expect(readdirSync(join(PACKAGE, 'vendor')).filter(name => name.endsWith('.tgz'))).toEqual([ENGINE.file.replace('vendor/', '')])
    const manifest = JSON.parse(readFileSync(join(PACKAGE, 'package.json'), 'utf8')) as { optionalDependencies: Record<string, string> }
    expect(manifest.optionalDependencies[ENGINE.package]).toBe(`file:./${ENGINE.file}`)
  })
  it('is what bun.lock installs', () => {
    expect(readFileSync(resolve(PACKAGE, '..', '..', 'bun.lock'), 'utf8')).toContain(`${ENGINE.package}@./${ENGINE.file}`)
  })
  it('runs on Node 22.5 to 24', () => {
    expect(['v22.5.0', '22.23.5', 'v24.1.0'].every(nodeRunsEngine)).toBe(true)
    expect(['v22.4.9', 'v20.19.0', 'v25.0.0', ''].some(nodeRunsEngine)).toBe(false)
  })
})

describe.skipIf(!hasNode)('the helper process', () => {
  let dir: string
  let root: string
  let store: string

  beforeAll(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'code-graph-host-')))
    root = join(dir, 'project')
    store = join(dir, 'store')
    mkdirSync(join(root, 'src'), { recursive: true })
    writeFileSync(join(root, 'src', 'tax.ts'), 'export function taxRate(country: string): number {\n  return country === "NL" ? 21 : 19\n}\n')
    writeFileSync(join(root, 'src', 'invoice.ts'), 'import { taxRate } from "./tax"\n\nexport function invoiceTotal(net: number, country: string): number {\n  return net + (net * taxRate(country)) / 100\n}\n')
    writeFileSync(join(root, 'src', 'api.ts'), 'import { invoiceTotal } from "./invoice"\n\nexport function postInvoice(body: { net: number; country: string }) {\n  return { total: invoiceTotal(body.net, body.country) }\n}\n')
    writeFileSync(join(root, 'PAYROLL.cbl'), `${['IDENTIFICATION DIVISION.', 'PROGRAM-ID. PAYROLL.', 'PROCEDURE DIVISION.', 'MAIN-PARA.', '    PERFORM CALC-TAX.', '    STOP RUN.', 'CALC-TAX.', '    DISPLAY "TAX".'].map(line => `       ${line}`).join('\n')}\n`)
    spawnSync('git', ['init', '-q'], { cwd: root })
    spawnSync('git', ['add', '.'], { cwd: root })
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('builds a graph, answers the four questions from it and leaves the project as it was', async () => {
    const before = readdirSync(root)
    const { messages, last } = build({ root, store, commit: 'abc' })
    expect(messages[0]).toEqual({ type: 'started', mode: 'full' })
    expect(last).toMatchObject({ type: 'done', mode: 'full', changed: true, manifest: { files: 4, commit: 'abc', root } })
    expect(readdirSync(root)).toEqual(before)
    expect(readdirSync(store).sort()).toEqual([readGraphManifest(store)!.file, 'graph.json'].sort())

    const [explore, callers, callees, impact, unknown] = await ask(store, root, [
      ['nxgraph_explore', { query: 'postInvoice taxRate' }],
      ['nxgraph_callers', { symbol: 'taxRate' }],
      ['nxgraph_callees', { symbol: 'invoiceTotal' }],
      ['nxgraph_impact', { symbol: 'taxRate' }],
      ['nxgraph_callers', { symbol: 'noSuchThing' }],
    ])
    expect(explore).toContain('**`src/tax.ts`**')
    expect(explore).toContain('return country === "NL" ? 21 : 19')
    expect(callers).toContain('invoiceTotal')
    expect(callees).toContain('taxRate')
    expect(impact).toContain('postInvoice')
    expect(unknown).toContain('not found')
  }, 60_000)

  it('reads COBOL', async () => {
    const [callers] = await ask(store, root, [['nxgraph_callers', { symbol: 'CALC-TAX' }]])
    expect(callers).toContain('MAIN-PARA')
  }, 60_000)

  it('updates a copy of the graph with what changed, and publishes nothing when nothing did', async () => {
    const first = readGraphManifest(store)!
    expect(build({ root, store }).last).toMatchObject({ type: 'done', mode: 'update', changed: false })
    expect(readGraphManifest(store)!.file).toBe(first.file)
    appendFileSync(join(root, 'src', 'api.ts'), '\nexport function previewInvoice(net: number) {\n  return invoiceTotal(net, "NL")\n}\n')
    expect(build({ root, store }).last).toMatchObject({ type: 'done', mode: 'update', changed: true })
    expect(readGraphManifest(store)!.file).not.toBe(first.file)
    const [callers] = await ask(store, root, [['nxgraph_callers', { symbol: 'invoiceTotal' }]])
    expect(callers).toContain('previewInvoice')
  }, 60_000)

  it('reads source from the asker\'s own checkout and says which file differs from the graph', async () => {
    const view = join(dir, 'worktree')
    mkdirSync(join(view, 'src'), { recursive: true })
    for (const name of ['tax.ts', 'invoice.ts', 'api.ts']) writeFileSync(join(view, 'src', name), readFileSync(join(root, 'src', name)))
    writeFileSync(join(view, 'src', 'tax.ts'), 'export function taxRate(country: string): number {\n  return country === "NL" ? 9 : 7\n}\n')
    const [explore] = await ask(store, view, [['nxgraph_explore', { query: 'taxRate' }]])
    expect(explore).toContain('? 9 : 7')
    expect(explore).not.toContain('? 21 : 19')
    expect(explore).toContain('changed')
  }, 60_000)

  it('ends itself at its memory limit; the finished graph stays and the next build cleans up', () => {
    const before = readGraphManifest(store)
    const { last, status } = build({ root, store, force: true, maxRssMb: 60 })
    expect(last).toEqual({ type: 'failed', code: 'memory' })
    expect(status).not.toBe(0)
    expect(readGraphManifest(store)).toEqual(before)
    removeAbandonedWork(root)
    expect(existsSync(join(root, WORK_FOLDER))).toBe(false)
  }, 60_000)

  it('refuses a repository with too many files before it reads them, and cleans up', () => {
    expect(build({ root, store: join(dir, 'other'), maxFiles: 3 }).last).toEqual({ type: 'failed', code: 'too_large' })
    expect(readGraphManifest(join(dir, 'other'))).toBeNull()
    expect(existsSync(join(root, WORK_FOLDER))).toBe(false)
  }, 60_000)

  it('starts again with one worker when the repository has more files than megabytes', () => {
    const large = join(dir, 'large')
    mkdirSync(large)
    for (let i = 0; i < 1_300; i++) writeFileSync(join(large, `part${i}.ts`), `export const part${i} = ${i}\n`)
    const env = { NXGRAPH_PARSE_WORKERS: '2', NXGRAPH_RESOLVE_WORKERS: '2' }
    const { messages, last } = build({ root: large, store: join(dir, 'large-store'), maxRssMb: 1_250, env })
    expect(last).toMatchObject({ type: 'done', mode: 'full', manifest: { files: 1_300 } })
    // The files were counted twice: the first time it stopped there
    const phases = messages.flatMap(message => (message.type === 'progress' ? [message.phase] : [])).filter((phase, index, all) => phase !== all[index - 1])
    expect(phases.filter(phase => phase === 'scanning')).toHaveLength(2)
    expect(existsSync(join(large, WORK_FOLDER))).toBe(false)
  }, 60_000)

  it('leaves a folder of that name alone when it is the project\'s own', () => {
    mkdirSync(join(root, WORK_FOLDER))
    writeFileSync(join(root, WORK_FOLDER, 'notes.txt'), 'mine')
    try {
      expect(build({ root, store }).last).toEqual({ type: 'failed', code: 'folder_in_use' })
      removeAbandonedWork(root)
      expect(readFileSync(join(root, WORK_FOLDER, 'notes.txt'), 'utf8')).toBe('mine')
    } finally {
      rmSync(join(root, WORK_FOLDER), { recursive: true })
    }
  }, 60_000)

  it('never indexes the home folder', () => {
    const run = spawnSync('node', [...hostFlags(512), host, 'build', JSON.stringify({ root: dir, store: join(dir, 'home-store'), engineId: ENGINE_ID })], { encoding: 'utf8', env: { ...process.env, HOME: dir, USERPROFILE: dir } })
    expect(run.stdout).toContain('"unsafe_folder"')
  }, 60_000)
})
