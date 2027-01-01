/**
 * The guides for TypeScript (docs/agents/kit-typescript.md) and for Python (sdks/python/README.md) from an empty folder to an agent that runs
 * and is tested, with nothing but what the pages show: their files, their commands and a model that follows a script.
 * packages/adk/src/kit/__tests__/guide.test.ts and sdks/python/tests/test_command.py hold the pages against the examples and the check.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { dataIn, startScriptedModel, type Asked, type Script, type ScriptedModelServer } from '../package-tests/__tests__/scripted-model.ts'
import { devFolders, type DevFolders } from './dev-command.ts'

const ROOT = resolve(import.meta.dir, '../../../..')
const page = readFileSync(join(ROOT, 'docs/agents/kit-typescript.md'), 'utf8').replaceAll('\r\n', '\n')
/** The blocks of the page before a heading. */
const blocks = (language: string, before = '\0') => [...page.split(before)[0]!.matchAll(new RegExp('```' + language + '\\n([\\s\\S]*?)\\n```', 'g'))].map(([, text]) => text!)

let folders: DevFolders
let model: ScriptedModelServer
let project: string
let shop: ChildProcess
let options: string[]
/** Port 4180 of the page may be taken on this machine. */
let port: number

beforeAll(async () => {
  folders = await devFolders()
  model = startScriptedModel()
  options = ['--model', 'made-up-1', '--model-service', model.url]
  port = await freePort()
  // the project stands beside the examples of the kit, where it finds "@nexgile/adk"
  mkdirSync(join(folders.root, 'node_modules/@nexgile'), { recursive: true })
  symlinkSync(join(ROOT, 'packages/adk'), join(folders.root, 'node_modules/@nexgile/adk'), 'junction')
  project = join(folders.root, 'my shop')
  mkdirSync(join(project, 'src'), { recursive: true })
  const shopFile = blocks('ts').find((block) => block.includes('Bun.serve('))!.replaceAll('4180', String(port))
  writeFileSync(join(project, 'package.json'), `{ "type": "module", ${/"nexgile": \{ "entry": "[^"]+" \}/.exec(page)![0]} }`)
  writeFileSync(join(project, 'src/index.ts'), blocks('ts', '## Build it and check it').join('\n\n'))
  writeFileSync(join(project, 'shop.ts'), shopFile)
  writeFileSync(join(project, '.nexgile-dev.yaml'), blocks('yaml').join('\n').replaceAll('4180', String(port)))
  shop = spawn(process.execPath, ['shop.ts'], { cwd: project, stdio: ['ignore', 'pipe', 'inherit'] })
  const [opened] = await new Promise<[Buffer]>((done) => shop.stdout!.once('data', (text: Buffer) => done([text])))
  expect(opened.toString()).toBe(`The shop is open: http://127.0.0.1:${port}/shops/mine/orders/A-17\n`)
}, 60_000)
afterAll(async () => {
  shop?.kill()
  await model?.stop()
  await folders?.remove()
}, 60_000)

/** Looks the order up and says where it is, as the instructions of the page want it. */
const looksUp: Script = ({ input, tools, answers: [order] }: Asked) => {
  if (order === undefined) return { tool: tools[0]!, input: { orderId: input.orderId! } }
  const { status, city } = dataIn(order) as { status: string; city: string }
  return { says: { answer: `Your order is ${status}, in ${city}.` } }
}

test('the agent of the page runs with "dev", passes its test, and fails it when it has not looked', async () => {
  model.script = looksUp
  const dev = folders.start(project, ['--run', 'sent-order', ...options])
  await dev.line(/^first-agent 1\.0\.0-dev\.\d+ is active: 9 files, no findings\.$/)
  await dev.line(/^A-17 answer: read get-order with \{"orderId":"A-17"\}$/)
  await dev.line(/^A-17: done, after [\d.]+ s.*: \{"answer":"Your order is sent, in Hamburg\."\}$/)
  // the policy is taken out, as the page says: the check names it at once
  const code = join(project, 'src/index.ts')
  const right = readFileSync(code, 'utf8')
  writeFileSync(code, right.replace('contents: [whereIsMyOrder, sentOrder, support]', 'contents: [whereIsMyOrder, sentOrder]'))
  await dev.line(/No policy allows the read "get-order" for the agent "order-helper"/)
  writeFileSync(code, right)
  await dev.line(/^A-17: done, /)
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
  expect(dev.read()).not.toContain('refused')

  const passed = await folders.call(['test', project, ...options])
  expect(passed).toEqual({ exit: 0, error: expect.stringContaining('\n1 test: 1 passed, 0 failed, 0 could not run.\n') })

  model.script = () => ({ says: { answer: 'Your order is on its way.' } })
  const blind = await folders.call(['test', project, ...options])
  expect(blind).toEqual({ exit: 1, error: expect.stringContaining('\n1 test: 0 passed, 1 failed, 0 could not run.\n') })
}, 180_000)

test('its next step, a decision in a run, passes its three tests with the same shop', async () => {
  model.script = looksUp
  writeFileSync(join(project, 'src/next-step.ts'), readFileSync(join(ROOT, 'packages/adk/examples/first-agent/src/next-step.ts')))
  writeFileSync(join(project, 'package.json'), '{ "type": "module", "nexgile": { "entry": "src/next-step.ts" } }')
  const { exit, error } = await folders.call(['test', project, ...options])
  expect({ exit, passed: [...error.matchAll(/^passed (\S+),/gm)].map(([, name]) => name).sort() }).toEqual({ exit: 0, passed: ['delivered-order', 'packed-order', 'sent-order'] })
}, 60_000)

test('the shop keeps nothing of a test, and an order that it does not know is not found', async () => {
  const at = `http://127.0.0.1:${port}`
  const { id, url } = (await (await fetch(`${at}/tests`, { method: 'POST', body: JSON.stringify({ start: { shop: { orders: [{ orderId: 'B-1', status: 'packed', city: 'Bonn' }] } } }) })).json()) as { id: string; url: string }
  expect(await (await fetch(`${url}/orders/B-1`)).json()).toEqual({ orderId: 'B-1', status: 'packed', city: 'Bonn' })
  expect((await fetch(`${at}/shops/mine/orders/B-1`)).status).toBe(404)
  expect(await (await fetch(`${at}/tests/${id}`, { method: 'DELETE' })).json()).toEqual({ gone: true })
  expect((await fetch(`${url}/orders/B-1`)).status).toBe(404)
})

const python = ['python3', 'python'].map((name) => Bun.which(name)).find((found) => found && Bun.spawnSync([found, '-c', 'import sys; sys.exit(sys.version_info < (3, 11))']).exitCode === 0)
if (!python) console.warn('guides.integration.ts: no Python 3.11 or later is installed, so the guide for Python was not tried.')
test.skipIf(!python)('the package of the guide for Python runs with "dev", also after the next "write", and passes its test', async () => {
  model.script = ({ input }) => ({ says: { topic: String(input.letter).includes('money back') ? 'refund' : 'other' } })
  const own = join(folders.root, 'in python')
  mkdirSync(own)
  const code = /```python\n([\s\S]*?)\n```/.exec(readFileSync(join(ROOT, 'sdks/python/README.md'), 'utf8').replaceAll('\r\n', '\n'))![1]!
  const write = (text: string) => {
    writeFileSync(join(own, 'hello.py'), text)
    const { stdout, stderr } = Bun.spawnSync([python!, '-m', 'nexgile_adk', 'write', 'hello.py', 'dist/hello'], { cwd: own, env: { ...process.env, PYTHONPATH: join(ROOT, 'sdks/python/src'), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', NEXGILE_AGENTS: folders.command } })
    expect(`${stdout}${stderr}`).toMatch(/^dist[/\\]hello: 5 files, digest [0-9a-f]{64}\s*$/)
  }
  write(code)
  const written = join(own, 'dist/hello')
  const dev = folders.start(written, ['--run', 'broken-lamp', ...options])
  const [, first] = await dev.line(/^(sort-letters 0\.1\.0-dev\.\d+) is active: 5 files, no findings\.$/)
  await dev.line(/^L-1 read: done: \{"topic":"refund"\}$/)
  await dev.line(/^L-1: done, /)
  const other = code.replace('max_model_calls=3', 'max_model_calls=4')
  expect(other).not.toBe(code)
  write(other)
  const [, second] = await dev.line(/^(sort-letters 0\.1\.0-dev\.\d+) is active, /)
  expect(second).not.toBe(first)
  await dev.line(/^L-1: done, /)
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
  expect(await folders.call(['test', written, ...options])).toEqual({ exit: 0, error: expect.stringContaining('\n1 test: 1 passed, 0 failed, 0 could not run.\n') })
}, 180_000)

async function freePort(): Promise<number> {
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response() })
  const found = server.port!
  await server.stop(true)
  return found
}
