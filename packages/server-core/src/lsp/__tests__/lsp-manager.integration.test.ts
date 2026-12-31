/**
 * Language servers end to end in the main process: the real typescript-language-server shipped
 * with the app (on Node.js from PATH), and Pyright when it is installed. Each suite is skipped when
 * what it needs is missing.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type { LspFileDiagnostics, LspServerStatus } from '@nexgile/shared/protocol'
import { findOnPath } from '../../debug/runtimes'
import { LspManager } from '../lsp-manager'
import { findPackageDir, resolveServerSpecs, type LanguageServerSpec } from '../servers'
import { fileUri, uriToPath } from '../uri'

const node = findOnPath('node')
const hasTypeScriptServer = !!node && !!findPackageDir('typescript-language-server', [__dirname])
const hasPyright = !!findOnPath('pyright-langserver')

function servers(custom: Parameters<typeof resolveServerSpecs>[0]['custom'] = []): LanguageServerSpec[] {
  return resolveServerSpecs({
    enabled: true,
    custom,
    findPackage: name => findPackageDir(name, [__dirname]),
    nodeRuntime: node ? { command: node, env: {} } : null,
    findOnPath: command => findOnPath(command),
    isFolderTrusted: () => false,
  })
}

class Recorder {
  diagnostics: LspFileDiagnostics[] = []
  statuses: LspServerStatus[] = []
  readonly manager: LspManager
  constructor(resolve: () => LanguageServerSpec[] = () => servers(), idleStopMs = 60_000) {
    this.manager = new LspManager({ resolveServers: resolve, idleStopMs, lookEveryMs: 100 })
    this.manager.setEvents({
      onDiagnostics: d => { this.diagnostics.push(d) },
      onStatus: s => { this.statuses.push(s) },
    })
  }
  /** The latest diagnostics a server reported for a file */
  latest(path: string, serverId: string): LspFileDiagnostics | undefined {
    return [...this.diagnostics].reverse().find(d => d.path === path && d.serverId === serverId)
  }
  async waitFor<T>(check: () => T | undefined | null | false, what: string, timeoutMs = 60_000): Promise<T> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const value = check()
      if (value) return value
      if (Date.now() > deadline) {
        throw new Error(`Timed out waiting for ${what}; statuses: ${JSON.stringify(this.statuses)}; diagnostics: ${JSON.stringify(this.diagnostics).slice(0, 2000)}`)
      }
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
}

/** The tsserver this test's language server started: a process below this one. */
function tsserverPid(): number | undefined {
  const processes = execFileSync('ps', ['-A', '-o', 'pid=,ppid=,args='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .split('\n')
    .map(line => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line))
    .filter(match => match !== null)
    .map(match => ({ pid: Number(match[1]), parent: Number(match[2]), args: match[3]! }))
  const parentOf = new Map(processes.map(({ pid, parent }) => [pid, parent]))
  const isBelow = (pid: number): boolean => {
    for (let at = parentOf.get(pid); at; at = parentOf.get(at)) if (at === process.pid) return true
    return false
  }
  return processes.find(({ pid, args }) => args.includes('tsserver.js') && isBelow(pid))?.pid
}

let dir: string
let recorder: Recorder | null = null

afterEach(async () => {
  await recorder?.manager.stopAll()
  recorder = null
  if (!dir) return
  // On Windows the language server can hold the folder for a moment after it stops (EBUSY)
  for (let attempt = 0; ; attempt++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      return
    } catch (error) {
      if (attempt >= 30) throw error
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
})

describe.skipIf(!hasTypeScriptServer)('TypeScript (typescript-language-server)', () => {
  it('reports a type error, follows edits, and clears it when fixed', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-ts-'))
    const file = join(dir, 'app.ts')
    const text = 'const count: number = "three"\nexport { count }\n'
    writeFileSync(file, text)
    recorder = new Recorder()
    const { manager } = recorder

    const opened = manager.didOpen('client-1', { root: dir, path: file, languageId: 'typescript', version: 1, text })
    expect(opened.serverIds).toEqual(['typescript'])
    const errors = await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics.length ? recorder!.latest(file, 'typescript') : null, 'a type error')
    expect(errors.root).toBe(dir)
    const [error] = errors.diagnostics
    expect(error).toMatchObject({ line: 1, column: 7, severity: 'error', source: 'typescript', code: '2322' })
    expect(error!.message).toContain("Type 'string' is not assignable to type 'number'")
    expect(recorder.statuses.map(s => s.state)).toContain('running')

    // An incremental edit: replace `"three"` (columns 23-30) with `3`
    manager.didChange('client-1', dir, file, 2, [{ range: { startLine: 1, startColumn: 23, endLine: 1, endColumn: 30 }, text: '3' }])
    await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics.length === 0, 'the error to clear')

    // Breaking it again with a whole-text change
    manager.didChange('client-1', dir, file, 3, [{ text: 'const count: number = 3\ncount.nope()\n' }])
    const again = await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics[0], 'the new error')
    expect(again.line).toBe(2)
    expect(again.message).toContain("Property 'nope' does not exist")

    // The folder's state lists the server and the file's diagnostics
    const state = manager.getState(dir)
    expect(state.servers.map(s => [s.serverId, s.state])).toEqual([['typescript', 'running']])
    expect(state.diagnostics.map(d => d.path)).toEqual([file])
    expect(manager.getState('/elsewhere').servers).toEqual([])
  }, 120_000)

  it.skipIf(process.platform === 'win32')('says that the program that checks was killed, takes its problems away, and starts again', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-killed-'))
    const file = join(dir, 'app.ts')
    const text = 'const count: number = "three"\nexport { count }\n'
    writeFileSync(file, text)
    recorder = new Recorder()
    const { manager } = recorder
    const open = () => manager.didOpen('client-1', { root: dir, path: file, languageId: 'typescript', version: 1, text })
    open()
    await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics.length, 'a type error')

    // What the system does to it when the memory is used up
    process.kill(tsserverPid()!, 'SIGKILL')
    const failed = await recorder.waitFor(() => recorder!.statuses.find(s => s.state === 'error'), 'the server to be reported', 10_000)
    expect(failed.error).toBe('TypeScript language server exited (SIGKILL)')
    expect(recorder.latest(file, 'typescript')?.diagnostics).toEqual([])
    expect(manager.getState(dir).servers.map(s => s.state)).toEqual(['error'])

    open()
    await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics.length, 'the type error again')
    expect(await manager.ask({ root: dir, path: file, feature: 'definition', line: 2, column: 10 })).toMatchObject({ places: [{ path: file, line: 1 }] })
  }, 120_000)

  it('opens .tsx files as TypeScript React', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-tsx-'))
    const file = join(dir, 'view.tsx')
    // JSX parses only in a typescriptreact document: as plain TypeScript it is a syntax error (TS1xxx)
    const text = 'export const v = <div id="x" />\n'
    writeFileSync(file, text)
    recorder = new Recorder()
    recorder.manager.didOpen('client-1', { root: dir, path: file, languageId: 'typescript', version: 1, text })
    const reported = await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics.length ? recorder!.latest(file, 'typescript')!.diagnostics : null, 'the JSX diagnostics')
    expect(reported.some(d => d.message.includes('jsx-runtime'))).toBe(true)
    expect(reported.filter(d => /^1\d{3}$/.test(d.code ?? ''))).toEqual([])
  }, 120_000)

  it('keeps one text of a file that is open in two windows, although each says what changed in its own', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-two-'))
    const file = join(dir, 'a.ts')
    const before = 'export function a() {\n  return 1\n}\n'
    // One line more: with the places of the old text, a second replacement would leave the last line there twice
    const after = '/** One. */\nexport function a() {\n  return 1\n}\n'
    writeFileSync(file, before)
    recorder = new Recorder()
    const { manager } = recorder
    const open = (client: string) => manager.didOpen(client, { root: dir, path: file, languageId: 'typescript', version: 1, text: before })
    const all = (lines: number, text: string) => [{ range: { startLine: 1, startColumn: 1, endLine: lines, endColumn: 1 }, text }]
    const problems = () => recorder!.latest(file, 'typescript')?.diagnostics.map(d => d.message)
    open('client-1')
    open('client-2')

    // The agent wrote the file: both windows read it again
    manager.didChange('client-1', dir, file, 2, all(4, after))
    manager.didChange('client-2', dir, file, 2, all(4, after))
    // The second window types something wrong, in the places that it shows
    manager.didChange('client-2', dir, file, 3, [{ range: { startLine: 3, startColumn: 10, endLine: 3, endColumn: 11 }, text: 'nope' }])
    await recorder.waitFor(() => problems()?.length, 'the new error')
    expect(problems()).toEqual(["Cannot find name 'nope'."])

    // It closes without saving that: the first window's text counts again
    manager.didClose('client-2', dir, file)
    await recorder.waitFor(() => problems()?.length === 0, 'the error to clear')
  }, 120_000)

  it('stops a server once its last file closes, and when the window goes away', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-idle-'))
    const file = join(dir, 'a.ts')
    writeFileSync(file, 'export const a: string = 1\n')
    recorder = new Recorder(() => servers(), 200)
    const { manager } = recorder
    manager.didOpen('client-1', { root: dir, path: file, languageId: 'typescript', version: 1, text: 'export const a: string = 1\n' })
    await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics.length, 'an error')
    expect(manager.serverCount).toBe(1)

    // A second window has it open too: closing it in the first keeps the server
    manager.didOpen('client-2', { root: dir, path: file, languageId: 'typescript', version: 1, text: 'export const a: string = 1\n' })
    manager.didClose('client-1', dir, file)
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(manager.serverCount).toBe(1)

    // The second window goes away: the server stops after the idle delay and its diagnostics clear
    manager.releaseClient('client-2')
    await recorder.waitFor(() => recorder!.statuses.at(-1)?.state === 'stopped', 'the server to stop', 15_000)
    expect(manager.serverCount).toBe(0)
    expect(recorder.latest(file, 'typescript')?.diagnostics).toEqual([])
  }, 120_000)
})

describe.skipIf(!hasTypeScriptServer)('what the editor asks (typescript-language-server)', () => {
  it('finds a definition and the uses in other files, and renames in all of them', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-ask-'))
    writeFileSync(join(dir, 'tsconfig.json'), '{ "compilerOptions": { "strict": true, "module": "esnext", "moduleResolution": "bundler", "noEmit": true } }\n')
    const price = join(dir, 'price.ts')
    const card = join(dir, 'card.ts')
    const page = join(dir, 'page.ts')
    const priceText = '/** The price with tax. */\nexport function gross(net: number): number {\n  return net * 1.2\n}\n'
    writeFileSync(price, priceText)
    const cardText = "import { gross } from './price'\nexport const card = gross(10)\n"
    writeFileSync(card, cardText)
    writeFileSync(page, "import { gross } from './price'\nexport const page = gross(1) + gross(2)\n")
    recorder = new Recorder()
    const { manager } = recorder
    manager.didOpen('client-1', { root: dir, path: card, languageId: 'typescript', version: 1, text: cardText })

    // Asked before the server runs: the answer waits for it
    const asked = { root: dir, path: card, line: 2, column: 22 }
    expect(await manager.ask({ ...asked, feature: 'definition' })).toEqual({ places: [{ path: price, line: 2, column: 17, endLine: 2, endColumn: 22 }] })
    expect(manager.getState(dir).servers[0]!.features).toEqual(['definition', 'references', 'rename', 'format', 'hover'])

    const uses = (await manager.ask({ ...asked, feature: 'references' })).places!
    expect(uses.map(use => `${use.path.slice(dir.length + 1)}:${use.line}:${use.column}`).sort()).toEqual(['card.ts:1:10', 'card.ts:2:21', 'page.ts:1:10', 'page.ts:2:21', 'page.ts:2:32', 'price.ts:2:17'])

    const hover = (await manager.ask({ ...asked, feature: 'hover' })).contents!.join('\n')
    expect(hover).toContain('gross(net: number): number')
    expect(hover).toContain('The price with tax.')

    // SHW-7: the names in sight, the nearest first; a member of a name after its dot
    const names = await manager.names(dir, card, { line: 2, column: 21 }, { most: 60, limitMs: 5_000 })
    expect(names.some(name => name.startsWith('gross'))).toBe(true)
    expect(names.length).toBeLessThanOrEqual(60)
    expect(await manager.names(dir, page, { line: 1, column: 1 }, { most: 60, limitMs: 5_000 })).toEqual([])

    // Where it is only imported, it gets another name there and keeps its own elsewhere, as in VS Code
    const alias = await manager.ask({ ...asked, feature: 'rename', newName: 'withTax' })
    expect(alias.files!.map(file => [file.path, file.edits.map(edit => edit.text)])).toEqual([[card, ['gross as withTax', 'withTax']]])

    manager.didOpen('client-1', { root: dir, path: price, languageId: 'typescript', version: 1, text: priceText })
    const renamed = await manager.ask({ root: dir, path: price, line: 2, column: 17, feature: 'rename', newName: 'withTax' })
    expect(renamed.files!.map(file => [file.path.slice(dir.length + 1), file.edits.length]).sort()).toEqual([['card.ts', 2], ['page.ts', 3], ['price.ts', 1]])
    expect(renamed.files!.flatMap(file => file.edits).every(edit => edit.text === 'withTax')).toBe(true)

    // Nothing there, a place that has no name, a file that is not open
    expect(await manager.ask({ ...asked, column: 27, feature: 'rename', newName: 'x' })).toEqual({ files: [] })
    expect(await manager.ask({ root: dir, path: page, line: 1, column: 10, feature: 'definition' })).toEqual({})
  }, 120_000)

  // Playwright's tests beside a .NET solution, a plain JavaScript project
  for (const kind of ['in a repository', 'in a folder without Git']) {
    it(`finds the uses in files that no tsconfig.json lists, and renames in all of them, ${kind}`, async () => {
      dir = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-lsp-loose-')))
      const put = (name: string, text: string): string => {
        const path = join(dir, name)
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, text)
        return path
      }
      const helpersText = 'export function emptyCart(page: string): string {\n  return page\n}\nexport default emptyCart\n'
      const helpers = put('e2e/cart-helpers.ts', helpersText)
      const cartText = "import { emptyCart } from './cart-helpers'\nemptyCart('a')\n"
      const cart = put('e2e/cart.spec.ts', cartText)
      // One with a mistake of its own: nobody opened it, so its problem belongs in no list
      const checkout = put('e2e/checkout 🎁.spec.ts', "import { emptyCart } from './cart-helpers'\nconst count: number = 'three'\nemptyCart('b')\n")
      put('e2e/deep/staff.spec.js', "import { emptyCart } from '../cart-helpers'\nemptyCart('c')\n")
      put('e2e/other.spec.ts', "import clear from './cart-helpers'\nclear('d')\n")
      put('e2e/unrelated.spec.ts', 'const emptyCart = 1\nexport { emptyCart }\n')
      put('node_modules/shop/index.ts', "import { emptyCart } from '../../e2e/cart-helpers'\nemptyCart('e')\n")
      if (kind === 'in a repository') execFileSync('git', ['init', '-q', dir])
      recorder = new Recorder()
      const { manager } = recorder
      const show = (path: string) => path.slice(dir.length + 1).replaceAll('\\', '/')
      manager.didOpen('client-1', { root: dir, path: helpers, languageId: 'typescript', version: 1, text: helpersText })
      manager.didOpen('client-1', { root: dir, path: cart, languageId: 'typescript', version: 1, text: cartText })

      const asked = { root: dir, path: helpers, line: 1, column: 20 }
      const uses = (await manager.ask({ ...asked, feature: 'references' })).places!
      expect([...new Set(uses.map(use => show(use.path)))].sort()).toEqual(['e2e/cart-helpers.ts', 'e2e/cart.spec.ts', 'e2e/checkout 🎁.spec.ts', 'e2e/deep/staff.spec.js', 'e2e/other.spec.ts'])

      const renamed = (await manager.ask({ ...asked, feature: 'rename', newName: 'clearCart' })).files!
      expect(renamed.map(file => [show(file.path), file.edits.length]).sort()).toEqual([['e2e/cart-helpers.ts', 2], ['e2e/cart.spec.ts', 2], ['e2e/checkout 🎁.spec.ts', 2], ['e2e/deep/staff.spec.js', 2]])

      // The editor opens one of them: its text counts now, not the one on disk, and its problems are shown
      expect(recorder.diagnostics.filter(d => d.path === checkout)).toEqual([])
      manager.didOpen('client-1', { root: dir, path: checkout, languageId: 'typescript', version: 1, text: "import { emptyCart } from './cart-helpers'\nconst count: number = 'three'\n" })
      await recorder.waitFor(() => recorder!.latest(checkout, 'typescript')?.diagnostics.length, 'the problem of the open file')
      expect((await manager.ask({ ...asked, feature: 'rename', newName: 'clearCart' })).files!.find(file => file.path === checkout)!.edits).toHaveLength(1)
    }, 120_000)
  }

  it('formats the text the editor holds, not the one on disk', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-format-'))
    const file = join(dir, 'a.ts')
    writeFileSync(file, 'export const a = 1\n')
    recorder = new Recorder()
    recorder.manager.didOpen('client-1', { root: dir, path: file, languageId: 'typescript', version: 1, text: 'export function a( ) {\nreturn 1\n}\n' })
    const { files } = await recorder.manager.ask({ root: dir, path: file, feature: 'format', tabSize: 2, insertSpaces: true })
    expect(files).toHaveLength(1)
    expect(files![0]!.path).toBe(file)
    expect(files![0]!.edits).toContainEqual({ line: 2, column: 1, endLine: 2, endColumn: 1, text: '  ' })
  }, 120_000)
})

/** A server that writes down what it is told, and knows one place for every question. */
const TELLTALE = `
const { appendFileSync } = require('node:fs')
let rest = Buffer.alloc(0)
const send = (message) => { const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message })); process.stdout.write('Content-Length: ' + body.length + '\\r\\n\\r\\n'); process.stdout.write(body) }
process.stdin.on('data', (chunk) => {
  rest = Buffer.concat([rest, chunk])
  for (;;) {
    const head = rest.indexOf('\\r\\n\\r\\n')
    if (head < 0) return
    const length = Number(/Content-Length: (\\d+)/.exec(rest.subarray(0, head).toString())[1])
    if (rest.length < head + 4 + length) return
    const message = JSON.parse(rest.subarray(head + 4, head + 4 + length).toString())
    rest = rest.subarray(head + 4 + length)
    if (message.method === 'exit') process.exit(0)
    if (/didSave|didChangeWatchedFiles/.test(message.method)) appendFileSync(process.argv[2], message.method + ' ' + JSON.stringify(message.params) + '\\n')
    if (message.id === undefined) continue
    if (message.method === 'initialize') send({ id: message.id, result: { capabilities: { textDocumentSync: { openClose: true, change: 1, save: true }, definitionProvider: true } } })
    else send({ id: message.id, result: null })
  }
})
`

describe.skipIf(!node)('a server that ends', () => {
  it('says why, also when it closes its output first, without the lines of the stack trace', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-why-'))
    const script = join(dir, 'server.cjs')
    const trace = Array.from({ length: 30 }, (_, i) => `\\tfrom /opt/rbenv/versions/3.3.6/lib/ruby/3.3.0/rubygems.rb:${i}:in \`activate\'`).join('\\n')
    writeFileSync(script, `require('node:fs').closeSync(1); setTimeout(() => { process.stderr.write("dependency.rb:301: Could not find 'rbs' among 73 gems\\n${trace}\\n"); process.exit(1) }, 200)`)
    recorder = new Recorder(() => servers([{ id: 'ruby', name: 'Ruby', command: node!, args: [script], languages: ['ruby'], extensions: ['.rb'] }]))
    recorder.manager.didOpen('client-1', { root: dir, path: join(dir, 'a.rb'), languageId: 'ruby', version: 1, text: '' })
    const status = await recorder.waitFor(() => recorder!.statuses.find(s => s.state === 'error'), 'the failure')
    expect(status.error).toBe("Ruby language server exited (code 1): dependency.rb:301: Could not find 'rbs' among 73 gems")
  }, 30_000)
})

describe.skipIf(!node)('files that the editor writes', () => {
  it('every server of the folder hears of them, and which of its open files were saved', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-saved-'))
    const script = join(dir, 'server.cjs')
    const told = join(dir, 'told.log')
    writeFileSync(script, TELLTALE)
    writeFileSync(told, '')
    const open = join(dir, 'main.go')
    const closed = join(dir, 'quote.go')
    recorder = new Recorder(() => servers([{ id: 'go', name: 'Go', command: node!, args: [script, told], languages: ['go'], extensions: ['.go'] }]))
    const { manager } = recorder
    manager.didOpen('client-1', { root: dir, path: open, languageId: 'go', version: 1, text: 'package main\n' })
    await recorder.waitFor(() => recorder!.statuses.at(-1)?.state === 'running', 'the server to run')
    expect(recorder.statuses.at(-1)!.features).toEqual(['definition'])

    manager.didSave('/elsewhere', ['/elsewhere/main.go'])
    manager.didSave(dir, [open, closed])
    await recorder.waitFor(() => readFileSync(told, 'utf8').includes('didSave'), 'the report')
    expect(readFileSync(told, 'utf8').trim().split('\n')).toEqual([
      `workspace/didChangeWatchedFiles ${JSON.stringify({ changes: [{ uri: fileUri(open), type: 2 }, { uri: fileUri(closed), type: 2 }] })}`,
      `textDocument/didSave ${JSON.stringify({ textDocument: { uri: fileUri(open) } })}`,
    ])
    // It cannot rename, and says nothing about it
    expect(await manager.ask({ root: dir, path: open, feature: 'rename', line: 1, column: 9, newName: 'x' })).toEqual({})
  }, 60_000)
})

/** A server that reads the project's packages once, when it starts, as csharp-ls does. */
const READS_PACKAGES_ONCE = `
const { existsSync } = require('node:fs')
const restored = existsSync(process.argv[2])
let rest = Buffer.alloc(0)
const send = (message) => { const body = Buffer.from(JSON.stringify({ jsonrpc: '2.0', ...message })); process.stdout.write('Content-Length: ' + body.length + '\\r\\n\\r\\n'); process.stdout.write(body) }
process.stdin.on('data', (chunk) => {
  rest = Buffer.concat([rest, chunk])
  for (;;) {
    const head = rest.indexOf('\\r\\n\\r\\n')
    if (head < 0) return
    const length = Number(/Content-Length: (\\d+)/.exec(rest.subarray(0, head).toString())[1])
    if (rest.length < head + 4 + length) return
    const message = JSON.parse(rest.subarray(head + 4, head + 4 + length).toString())
    rest = rest.subarray(head + 4 + length)
    if (message.method === 'exit') process.exit(0)
    if (message.method === 'textDocument/didOpen' && !restored) {
      const range = { start: { line: 0, character: 6 }, end: { line: 0, character: 14 } }
      send({ method: 'textDocument/publishDiagnostics', params: { uri: message.params.textDocument.uri, diagnostics: [{ range, severity: 1, code: 'CS0246', message: 'Pgvector could not be found (process ' + process.pid + ')' }] } })
    }
    if (message.id === undefined) continue
    if (message.method === 'initialize') send({ id: message.id, result: { capabilities: { textDocumentSync: { openClose: true, change: 1 } } } })
    else send({ id: message.id, result: null })
  }
})
`

describe.skipIf(!node)('a running server that is started again', () => {
  it('learns of the packages that were restored meanwhile: its old errors go, in every file, and it stays one', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-restart-'))
    const script = join(dir, 'server.cjs')
    const packages = join(dir, 'project.assets.json')
    writeFileSync(script, READS_PACKAGES_ONCE)
    const files = ['CatalogApi.cs', 'OrdersApi.cs'].map(name => ({ root: dir, path: join(dir, name), languageId: 'csharp', version: 1, text: 'using Pgvector;\n' }))
    recorder = new Recorder(() => servers([{ id: 'csharp', name: 'C#', command: node!, args: [script, packages], languages: ['csharp'], extensions: ['.cs'] }]))
    const { manager } = recorder
    for (const file of files) manager.didOpen('client-1', file)
    const errors = () => files.map(file => recorder!.latest(file.path, 'csharp')?.diagnostics.map(d => d.code) ?? null)
    await recorder.waitFor(() => errors().every(codes => codes?.length === 1), 'the errors before the restore')

    writeFileSync(packages, '{}')
    // Opening the file once more changes nothing: the server runs
    manager.didOpen('client-1', files[0]!)
    expect(errors()).toEqual([['CS0246'], ['CS0246']])

    const before = recorder.statuses.length
    expect(manager.didOpen('client-1', { ...files[0]!, restart: true })).toEqual({ serverIds: ['csharp'] })
    expect(errors()).toEqual([[], []])
    await recorder.waitFor(() => recorder!.statuses.slice(before).some(s => s.state === 'running'), 'the new server to run')
    // The end of the old one is not told as the end of the new one
    expect(recorder.statuses.slice(before).map(s => s.state)).toEqual(['starting', 'running'])
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(errors()).toEqual([[], []])
    expect(manager.getState(dir)).toMatchObject({ servers: [{ serverId: 'csharp', state: 'running' }], diagnostics: [] })
    expect(manager.serverCount).toBe(1)
  }, 60_000)
})

describe.skipIf(!node)('files that somebody else changes', () => {
  it('a server that does not watch the folder is told of its files: new, changed and gone, not of ignored ones', async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-lsp-disk-')))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const script = join(dir, 'server.cjs')
    const told = join(dir, 'told.log')
    const path = (name: string) => join(dir, name)
    writeFileSync(script, TELLTALE)
    writeFileSync(told, '')
    writeFileSync(path('.gitignore'), 'vendor/\n')
    for (const name of ['a.go', 'b.go', 'notes.md']) writeFileSync(path(name), 'package main\n')
    recorder = new Recorder(() => servers([{ id: 'go', name: 'Go', command: node!, args: [script, told], languages: ['go'], extensions: ['.go'] }]))
    recorder.manager.didOpen('client-1', { root: dir, path: path('main.go'), languageId: 'go', version: 1, text: 'package main\n' })
    await recorder.waitFor(() => recorder!.statuses.at(-1)?.state === 'running', 'the server to run')
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(readFileSync(told, 'utf8')).toBe('')

    writeFileSync(path('a.go'), 'package other\n')
    rmSync(path('b.go'))
    writeFileSync(path('new 望.go'), 'package main\n')
    writeFileSync(path('notes.md'), 'other\n')
    mkdirSync(path('vendor'))
    writeFileSync(path('vendor/x.go'), 'package x\n')
    const changes = () => readFileSync(told, 'utf8').split('\n').filter(Boolean)
      .flatMap(line => (JSON.parse(line.slice(line.indexOf(' ') + 1)) as { changes: Array<{ uri: string; type: number }> }).changes)
      .map(change => `${change.type} ${uriToPath(change.uri)!.slice(dir.length + 1)}`).sort()
    await recorder.waitFor(() => changes().length >= 3, 'the changes')
    await new Promise(resolve => setTimeout(resolve, 300))
    expect(changes()).toEqual(['1 new 望.go', '2 a.go', '3 b.go'])
  }, 60_000)
})

describe.skipIf(!hasPyright)('Python (Pyright)', () => {
  it('reports errors in files that are not open (workspace diagnostics)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-py-'))
    const open = join(dir, 'main.py')
    const closed = join(dir, 'helpers.py')
    writeFileSync(open, 'from helpers import double\n\nprint(double(2))\nundefined_name\n')
    writeFileSync(closed, 'def double(x: int) -> int:\n    return x * 2\n\nvalue: int = "not a number"\n')
    recorder = new Recorder()
    recorder.manager.didOpen('client-1', { root: dir, path: open, languageId: 'python', version: 1, text: 'from helpers import double\n\nprint(double(2))\nundefined_name\n' })

    const inOpen = await recorder.waitFor(() => recorder!.latest(open, 'python')?.diagnostics.find(d => d.message.includes('undefined_name')), 'the open file\'s error')
    expect(inOpen.line).toBe(4)
    const inClosed = await recorder.waitFor(() => recorder!.latest(closed, 'python')?.diagnostics.find(d => d.severity === 'error'), 'the closed file\'s error')
    expect(inClosed.line).toBe(4)
    expect(inClosed.source?.toLowerCase()).toContain('pyright')
  }, 120_000)

  it('takes an error back once somebody else, such as the agent, adds the missing file', async () => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'nexgile-lsp-py-disk-')))
    execFileSync('git', ['init', '-q'], { cwd: dir })
    const open = join(dir, 'use.py')
    const text = 'from leaks import litres\n\nprint(litres(3))\n'
    writeFileSync(open, text)
    recorder = new Recorder()
    recorder.manager.didOpen('client-1', { root: dir, path: open, languageId: 'python', version: 1, text })
    await recorder.waitFor(() => recorder!.latest(open, 'python')?.diagnostics.some(d => d.message.includes('could not be resolved')), 'the missing import')

    writeFileSync(join(dir, 'leaks.py'), 'def litres(minutes: int) -> int:\n    return minutes * 7\n')
    await recorder.waitFor(() => recorder!.latest(open, 'python')?.diagnostics.length === 0, 'the import to be found', 30_000)
    const answer = await recorder.manager.ask({ root: dir, path: open, feature: 'definition', line: 3, column: 8 })
    expect(answer.places?.map(place => place.path)).toEqual([join(dir, 'leaks.py')])
  }, 120_000)
})

describe('servers that cannot start', () => {
  it('reports a missing program as an error status for the folder', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-missing-'))
    const file = join(dir, 'main.rs')
    recorder = new Recorder(() => servers([{ id: 'rust', name: 'Rust', command: 'definitely-not-a-language-server-xyz', languages: ['rust'], extensions: ['.rs'] }]))
    const opened = recorder.manager.didOpen('client-1', { root: dir, path: file, languageId: 'rust', version: 1, text: 'fn main() {}\n' })
    expect(opened.serverIds).toEqual(['rust'])
    const failed = await recorder.waitFor(() => recorder!.statuses.find(s => s.serverId === 'rust' && s.state === 'error'), 'the error status')
    expect(failed.error).toContain('definitely-not-a-language-server-xyz was not found')
    expect(recorder.manager.getState(dir).servers[0]).toMatchObject({ serverId: 'rust', state: 'error', name: 'Rust' })
    // Files no server handles are left alone
    expect(recorder.manager.didOpen('client-1', { root: dir, path: join(dir, 'notes.txt'), languageId: 'plaintext', version: 1, text: '' }).serverIds).toEqual([])
  })

  it('reports a server that crashes', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nexgile-lsp-crash-'))
    const script = join(dir, 'crash.js')
    writeFileSync(script, 'process.stderr.write("boom: bad config\\n"); process.exit(3)\n')
    const nodeCommand = node ?? process.execPath
    recorder = new Recorder(() => [{ id: 'crashy', name: 'Crashy', command: nodeCommand, args: [script], languages: ['crash'], extensions: ['.crash'] }])
    recorder.manager.didOpen('client-1', { root: dir, path: join(dir, 'x.crash'), languageId: 'crash', version: 1, text: '' })
    const failed = await recorder.waitFor(() => recorder!.statuses.find(s => s.state === 'error'), 'the crash')
    expect(failed.error).toMatch(/exited|stopped/)
  })
})
