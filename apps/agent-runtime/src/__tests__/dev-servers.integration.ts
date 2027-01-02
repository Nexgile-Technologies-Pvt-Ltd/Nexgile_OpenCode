/** MCP servers that are programs on the machine of a developer (CNX-11): `nexgile-agents dev` starts them, and the same Runtime as in production speaks to them. With the official library of each version of the protocol. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { comeIn, devFolders, type Dev, type DevFolders } from './dev-command.ts'
import { change, openShop, type Shop } from './dev-shop.ts'

const DESK = resolve(import.meta.dir, '../../../../packages/agent-runtime/src/connectors/mcp/__tests__/stdio-server.ts')
const NO_DIGEST = `sha256:${'0'.repeat(64)}`
const LINK = /^Open (http:\/\/\S+)$/

let folders: DevFolders
let shop: Shop
beforeAll(async () => {
  folders = await devFolders()
  shop = await openShop()
}, 30_000)
afterAll(async () => {
  await shop?.close()
  await folders?.remove()
})

/** Who calls which tool of which server in the refund example. */
const TOOLS = [
  { file: 'ontology/reads/get-invoice.yaml', connection: 'desk', tool: 'get_invoice', before: 'call: { method: GET, path: "/invoices/{invoiceId}" }' },
  { file: 'ontology/reads/get-refund.yaml', connection: 'books', tool: 'get_refund', before: 'call: { method: GET, path: /refunds }' },
  { file: 'ontology/actions/book-refund.yaml', connection: 'books', tool: 'book_refund', before: 'call: { method: POST, path: /refunds }' },
]

function withPrograms(name: string): string {
  const folder = shop.fill(join(folders.root, name))
  writeFileSync(join(folder, 'connections.yaml'), 'connections:\n  desk: { kind: mcp, title: The desk, access: itself }\n  books: { kind: mcp, title: The books, access: itself }\n')
  for (const { file, connection, tool, before } of TOOLS) {
    change(join(folder, file), 'connection: ledgerly', `connection: ${connection}`)
    change(join(folder, file), before, `call: { tool: ${tool}, digest: "${NO_DIGEST}" }`)
  }
  for (const name of ['small-refund', 'large-refund-refused']) change(join(folder, `tests/${name}.yaml`), 'ledgerly:', 'books:')
  change(join(folder, 'ontology/actions/book-refund.yaml'), 'key_sent_as: { header: Idempotency-Key }', 'key_sent_as: { field: key }')
  change(join(folder, '.nexgile-dev.yaml'), /connections:\n {2}ledgerly.*\n/.exec(readFileSync(join(folder, '.nexgile-dev.yaml'), 'utf8'))![0], `features: [mcp, settings]
connections:
  desk: { kind: mcp, program: { command: ['${process.execPath}', '${DESK}', older] } }
  books: { kind: mcp, program: { command: ['${process.execPath}', '${DESK}', newer], env: [DESK_KEY] }, settings: { allow: { tools: [get_refund, book_refund] } } }
`)
  return folder
}

const logOf = (folder: string, name: string): string => readFileSync(join(folder, `.nexgile/dev/mcp-${name}.log`), 'utf8')
const isRunning = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

test('a run reads from the one and books in the other, with the digests that the Console gives for the package, and nothing goes on after Ctrl+C', async () => {
  const folder = withPrograms('programs')
  const dev: Dev = folders.start(folder, [], { DESK_KEY: 'word-of-the-desk', ANTHROPIC_API_KEY: 'word-of-the-vendor' })
  const [, link] = await dev.line(LINK)
  expect(dev.read().match(/^Program: "\w+" answers\. What it writes beside its answers is in \S+$/gm)!.map((line) => line.replace(/ is in .*\//, ' ')).toSorted()).toEqual([
    'Program: "books" answers. What it writes beside its answers mcp-books.log', 'Program: "desk" answers. What it writes beside its answers mcp-desk.log',
  ])
  const developer = await comeIn(link!, 'developer@localhost')
  for (const { file, connection, tool } of TOOLS) {
    const { status, body } = await developer.call('POST', `/mcp-servers/${connection}/for-package`, { tool })
    expect(status).toBe(200)
    const [digest] = /sha256:[0-9a-f]{64}/.exec(body.text)!
    change(join(folder, file), NO_DIGEST, digest)
  }
  await dev.line(/^refund 1\.0\.0-dev\.\d+ is active, after .*no findings\.$/)

  const runs = async (invoiceId: string) => {
    shop.reads('119.00')
    const { body } = await developer.call('POST', '/workflows/refund/runs', { input: { invoiceId, letter: 'The parcel came too late.' } })
    for (const end = performance.now() + 20_000; performance.now() < end; await Bun.sleep(20)) {
      const { body: found } = await developer.call('GET', `/runs/${body.runId}`)
      if (['done', 'failed', 'canceled'].includes(found.state)) return found
    }
    throw new Error(`The run does not end:\n${dev.read()}`)
  }
  const found = await runs('INV-1')
  expect(found.error).toBeNull()
  expect(found.state).toBe('done')
  expect(logOf(folder, 'books')).toContain('booked 119.00 for INV-1')
  expect(logOf(folder, 'desk')).not.toContain('booked')
  // each has the variables that its connection names, and nobody has the key of a model
  expect(logOf(folder, 'books')).toMatch(/^began \d+, with a key of the shell: word-of-the-desk, with a key of a model: none$/m)
  expect(logOf(folder, 'desk')).toMatch(/^began \d+, with a key of the shell: none, with a key of a model: none$/m)
  // the Runtime knows an address and a key, and no program
  const settings = readFileSync(join(folder, '.nexgile/dev/runtime.yaml'), 'utf8')
  expect(settings).toMatch(/"url": "http:\/\/127\.0\.0\.1:\d+\/desk"/)
  expect(settings).not.toContain('stdio-server')

  // one that is killed comes back with the next run
  const pidsOf = (name: string) => [...logOf(folder, name).matchAll(/^began (\d+)/gm)].map(([, pid]) => Number(pid))
  for (const pid of pidsOf('books')) if (isRunning(pid)) process.kill(pid, 'SIGKILL')
  await dev.line(/^The program of "books" has ended by itself(?: with 1)?: .* It is started again when a run needs it\.$/)
  expect((await runs('INV-2')).state).toBe('done')
  expect(logOf(folder, 'books')).toContain('booked 119.00 for INV-2')

  // another command is another program, and the Runtime goes on: its settings are the same
  change(join(folder, '.nexgile-dev.yaml'), 'older] }', 'older, --again] }')
  await dev.line(/^Program: "desk" answers\./)
  expect((await runs('INV-3')).state).toBe('done')
  expect(dev.read()).not.toContain('The Runtime starts again')

  const all = [...pidsOf('desk'), ...pidsOf('books')]
  expect(all.some(isRunning)).toBe(true)
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
  expect(all.filter(isRunning)).toEqual([])
}, 60_000)

test('a program that is not there, or is written down wrongly, stops nothing else: the person reads what to repair', async () => {
  const folder = withPrograms('wrong')
  const settings = join(folder, '.nexgile-dev.yaml')
  change(settings, 'env: [DESK_KEY]', 'env: [NOT_THERE]')
  const { exit, error } = await folders.call(['dev', folder])
  expect(exit).toBe(1)
  expect(error).toContain('The variable NOT_THERE is empty or not set.')
  change(settings, ', env: [NOT_THERE]', '')
  change(settings, `command: ['${process.execPath}', '${DESK}', newer]`, 'command: [no-such-program]')
  const dev = folders.start(folder)
  await dev.line(/^The program of "books" cannot be started: there is no program "no-such-program"\. It is started again when a run needs it\.$/)
  await dev.line(LINK)
  change(settings, 'command: [no-such-program]', 'command: no-such-program')
  await dev.line(/Write \{ command: \[<program>, <argument>, …\] \} here/)
  await dev.line(/^1 error.*The Runtime goes on with the settings of before\.$/)
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
}, 60_000)

test('tests of a package never start one', async () => {
  const folder = withPrograms('for-tests')
  const { exit, error } = await folders.call(['test', folder])
  expect(exit).toBe(1)
  expect(error).toContain('Only "nexgile-agents dev" starts an MCP server that is a program of this machine, and in')
  expect(error).toContain('"books", "desk" are such')
})
