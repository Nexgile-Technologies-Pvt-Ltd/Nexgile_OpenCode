/**
 * The extension host (#67) runs a real extension: the host is bundled as for the app and started
 * under Node, then loads the demo extension from disk, activates it and answers requests.
 */

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { spawn, type ChildProcess } from 'child_process'
import { createInterface } from 'readline'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { buildSync } from 'esbuild'
import type { HostInit, HostToMain, MainToHost } from '@nexgile/shared/extensions'
import { parseExtensionManifest } from '@nexgile/shared/extensions'
import { configurationDefaults } from '@nexgile/shared/extensions/contributions'
import { listInstalled, installFromFolder } from '@nexgile/shared/extensions/storage'
import { demoExtensionFiles, DEMO_ID } from './demo-extension'
import { globToRegExp, matchSelector, toWire } from '../host'
import { Range, Uri } from '../types'

let root = ''
let realRoot = ''
let child: ChildProcess
const received: HostToMain[] = []
const waiters: Array<{ match: (m: HostToMain) => boolean; resolve: (m: HostToMain) => void }> = []
let nextId = 1
/** How the test answers the host's requests (prompts, configuration updates). */
let answer: (method: string, params: unknown[]) => unknown = () => undefined
/** Whether the host had activated the extension before the activate message (the first test checks it). */
let activatedEarly: boolean | undefined
const configurationUpdates: Array<[string, unknown]> = []

function send(message: MainToHost): void {
  child.stdin!.write(`${JSON.stringify(message)}\n`)
}

/**
 * Bun's IPC doesn't talk to Node's, so a small Node script forks the host (as the app's
 * utilityProcess would) and relays its messages as JSON lines.
 */
const RELAY = `
const { fork } = require('child_process')
const readline = require('readline')
const host = fork(process.argv[2], [], { stdio: ['ignore', 'pipe', 'inherit', 'ipc'] })
host.stdout.pipe(process.stderr)
host.on('message', m => process.stdout.write(JSON.stringify(m) + '\\n'))
host.on('exit', code => process.exit(code ?? 0))
readline.createInterface({ input: process.stdin }).on('line', line => host.send(JSON.parse(line)))
`

function waitFor(match: (m: HostToMain) => boolean, timeoutMs = 10_000): Promise<HostToMain> {
  const found = received.find(match)
  if (found) return Promise.resolve(found)
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for the extension host')), timeoutMs)
    waiters.push({ match, resolve: (m) => { clearTimeout(timer); resolve(m) } })
  })
}

function request(method: string, ...params: unknown[]): Promise<unknown> {
  const id = nextId++
  send({ type: 'request', id, method: method as never, params })
  return waitFor(m => m.type === 'response' && m.id === id).then((m) => {
    const response = m as Extract<HostToMain, { type: 'response' }>
    if (response.error) throw new Error(response.error)
    return response.result
  })
}

const DOC = (text: string) => ({ uri: Uri.file(join(root, 'a.nxdemo')).toString(), languageId: 'nxdemo', version: 1, text })

beforeAll(async () => {
  // Through a link where the system has them: Node names an extension's files by their real path, and the host
  // must still know them as the extension's (DSK-12: macOS's temp folder is a link, /var to /private/var)
  realRoot = mkdtempSync(join(tmpdir(), 'ext-host-'))
  root = process.platform === 'win32' ? realRoot : `${realRoot}-link`
  if (root !== realRoot) symlinkSync(realRoot, root)
  const source = join(root, 'source')
  for (const [path, content] of Object.entries(demoExtensionFiles())) {
    mkdirSync(dirname(join(source, path)), { recursive: true })
    writeFileSync(join(source, path), content)
  }
  const dir = join(root, 'extensions')
  installFromFolder(source, { source: 'vscode', dir })
  const installed = listInstalled(dir)
  const outfile = join(root, 'extension-host.cjs')
  buildSync({ entryPoints: [join(import.meta.dir, '..', 'index.ts')], bundle: true, platform: 'node', format: 'cjs', outfile, external: ['electron'], logLevel: 'silent' })
  const relay = join(root, 'relay.cjs')
  writeFileSync(relay, RELAY)
  child = spawn('node', [relay, outfile], { stdio: ['pipe', 'pipe', 'inherit'] })
  createInterface({ input: child.stdout! }).on('line', (line) => {
    const message = JSON.parse(line) as HostToMain
    received.push(message)
    for (const waiter of [...waiters]) {
      if (waiter.match(message)) {
        waiters.splice(waiters.indexOf(waiter), 1)
        waiter.resolve(message)
      }
    }
    if (message.type === 'request') {
      if (message.method === 'updateConfiguration') configurationUpdates.push([message.params[0] as string, message.params[1]])
      Promise.resolve(answer(message.method, message.params)).then(result => send({ type: 'response', id: message.id, result }))
    }
  })
  const extension = installed[0]!
  const init: HostInit = {
    extensions: [{
      id: extension.id, displayName: extension.manifest!.displayName, version: extension.version, path: extension.path,
      main: join(extension.path, extension.manifest!.main!), activationEvents: ['onLanguage:nxdemo', 'onCommand:demo.hello', 'onCommand:demo.upper', 'onCommand:demo.pick', 'onCommand:demo.count'],
      packageJSON: JSON.parse(demoExtensionFiles()['package.json']!),
    }],
    configurationDefaults: configurationDefaults(installed),
    configuration: {},
    dataDir: join(root, 'data'),
    appName: 'Nexgile Code',
    appVersion: '0.0.0',
    language: 'en',
    workspaceFolders: [root],
    platform: process.platform,
  }
  send({ type: 'init', init })
  await waitFor(m => m.type === 'ready')
  // Activated here, not in the first test: in a random order (`bun test --randomize`) any test can run first, and
  // each needs the extension active (DSK-13)
  activatedEarly = received.some(m => m.type === 'activation')
  send({ type: 'activate', event: 'onLanguage:nxdemo' })
  await waitFor(m => m.type === 'commands')
})

afterAll(() => {
  child?.kill()
  if (root !== realRoot) rmSync(root, { force: true })
  if (realRoot) rmSync(realRoot, { recursive: true, force: true })
})

describe('extension host', () => {
  // A prompt answers nothing unless the test says how (each test's answer checks its own prompts)
  beforeEach(() => {
    answer = () => undefined
  })

  it('activates on the language and registers its commands and providers', async () => {
    expect(activatedEarly).toBe(false)
    const activation = await waitFor(m => m.type === 'activation') as Extract<HostToMain, { type: 'activation' }>
    expect(activation).toMatchObject({ extensionId: DEMO_ID, status: 'active' })
    const commands = await waitFor(m => m.type === 'commands') as Extract<HostToMain, { type: 'commands' }>
    expect(commands.commands).toEqual(expect.arrayContaining(['demo.hello', 'demo.upper', 'demo.pick', 'demo.count']))
    const kinds = received.filter(m => m.type === 'providerRegistered').map(m => (m as Extract<HostToMain, { type: 'providerRegistered' }>).kind)
    expect(kinds.sort()).toEqual(['completion', 'formatting', 'hover'])
    const completion = received.find(m => m.type === 'providerRegistered' && m.kind === 'completion') as Extract<HostToMain, { type: 'providerRegistered' }>
    expect(completion.selector).toBe('nxdemo')
    expect(completion.triggerCharacters).toEqual(['.'])
    // Output channel lines reach the main process
    await waitFor(m => m.type === 'log' && m.channel === 'Demo' && m.text === 'Demo activated 1 time(s)')
  })

  it('runs a command that asks the user and edits the active editor', async () => {
    answer = (method, params) => {
      if (method === 'prompt') {
        const prompt = params[0] as { kind: string; message: string; items: string[] }
        expect(prompt).toMatchObject({ kind: 'message', severity: 'info', message: 'Hello from Nexgile!', items: ['Insert', 'Close'], extensionId: DEMO_ID })
        return 'Insert'
      }
      return undefined
    }
    const result = await request('executeCommand', 'demo.hello', [], {
      document: DOC('let x = 1\n'),
      selections: [{ anchor: { line: 0, character: 3 }, active: { line: 0, character: 3 } }],
    }) as { result: unknown; edits: Array<{ uri: string; edits: unknown[] }> }
    expect(result.result).toBe('Nexgile')
    expect(result.edits).toHaveLength(1)
    expect(result.edits[0]!.edits).toEqual([{ range: { start: { line: 0, character: 3 }, end: { line: 0, character: 3 } }, newText: 'hello Nexgile' }])
  })

  it('runs a text editor command on the selection, or the whole document', async () => {
    const whole = await request('executeCommand', 'demo.upper', [], { document: DOC('let a\nprint b'), selections: [] }) as { edits: Array<{ edits: Array<{ newText: string }> }> }
    expect(whole.edits[0]!.edits[0]!.newText).toBe('LET A\nPRINT B')
    const part = await request('executeCommand', 'demo.upper', [], {
      document: DOC('let a\nprint b'),
      selections: [{ anchor: { line: 1, character: 0 }, active: { line: 1, character: 5 } }],
    }) as { edits: Array<{ edits: unknown[] }> }
    expect(part.edits[0]!.edits).toEqual([{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 5 } }, newText: 'PRINT' }])
  })

  it('shows a quick pick and uses the answer', async () => {
    answer = (method, params) => {
      if (method !== 'prompt') return undefined
      expect(params[0]).toMatchObject({ kind: 'quickPick', placeHolder: 'Pick a word', items: [{ label: 'alpha' }, { label: 'beta' }, { label: 'gamma' }] })
      return 'beta'
    }
    const result = await request('executeCommand', 'demo.pick', [], { document: DOC(''), selections: [] }) as { result: unknown; edits: Array<{ edits: Array<{ newText: string }> }> }
    expect(result.result).toBe('beta')
    expect(result.edits[0]!.edits[0]!.newText).toBe('beta')
  })

  it('reads settings the user changed and tells extensions about the change', async () => {
    send({ type: 'configuration', configuration: { 'demo.greeting': 'Pasha' }, changed: ['demo.greeting'] })
    try {
      answer = (method) => (method === 'prompt' ? 'Close' : undefined)
      const result = await request('executeCommand', 'demo.hello', [], { document: DOC(''), selections: [] }) as { result: unknown; edits: unknown[] }
      expect(result.result).toBe('Pasha')
      expect(result.edits).toEqual([])
    } finally {
      // Back to the default greeting for the tests after this one
      send({ type: 'configuration', configuration: {}, changed: ['demo.greeting'] })
    }
  })

  it('answers completion, hover and formatting requests through the extension providers', async () => {
    const handle = (kind: string) => (received.find(m => m.type === 'providerRegistered' && m.kind === kind) as { handle: number }).handle
    const completion = await request('provideCompletionItems', handle('completion'), DOC('let abc'), { line: 0, character: 3 }, { triggerKind: 0 }) as { items: Array<Record<string, unknown>> }
    expect(completion.items[0]).toMatchObject({ label: 'nexgileDemoWord', kind: 13, detail: 'From the demo extension', insertText: { snippet: 'nexgileDemoWord(${1:arg})' } })
    expect(completion.items[1]).toMatchObject({ label: 'line has 7 chars' })

    const hover = await request('provideHover', handle('hover'), DOC('let abc'), { line: 0, character: 5 }) as { contents: string[]; range: unknown }
    expect(hover).toEqual({ contents: ['**Demo hover**: abc'], range: { start: { line: 0, character: 4 }, end: { line: 0, character: 7 } } })

    const edits = await request('provideDocumentFormattingEdits', handle('formatting'), DOC('let  x   =  1   \nprint x'), { tabSize: 2, insertSpaces: true })
    expect(edits).toEqual([{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 16 } }, newText: 'let x = 1' }])
  })

  it('reports an unknown command as an editor command for the app', async () => {
    answer = (method, params) => (method === 'executeEditorCommand' ? `ran ${String(params[0])}` : undefined)
    const result = await request('executeCommand', 'editor.action.formatDocument', []) as { result: unknown }
    expect(result.result).toBe('ran editor.action.formatDocument')
  })

  it('persists globalState between activations', async () => {
    const result = await request('executeCommand', 'demo.count', []) as { result: unknown }
    expect(result.result).toBe(1)
  })
})

describe('host helpers', () => {
  it('matches document selectors like VS Code', () => {
    const document = { languageId: 'nxdemo', uri: Uri.file('/work/src/a.nxdemo') }
    expect(matchSelector('nxdemo', document)).toBe(10)
    expect(matchSelector('*', document)).toBe(5)
    expect(matchSelector(['python', { language: 'nxdemo', scheme: 'file' }], document)).toBe(10)
    expect(matchSelector({ scheme: 'untitled' }, document)).toBe(0)
    expect(matchSelector({ pattern: '**/*.nxdemo' }, document)).toBe(10)
    expect(matchSelector({ pattern: '**/*.py' }, document)).toBe(0)
  })

  it('matches globs for findFiles', () => {
    expect(globToRegExp('**/*.ts').test('src/a/b.ts')).toBe(true)
    expect(globToRegExp('**/*.ts').test('b.ts')).toBe(true)
    expect(globToRegExp('src/*.{js,ts}').test('src/x.js')).toBe(true)
    expect(globToRegExp('src/*.{js,ts}').test('src/a/x.js')).toBe(false)
  })

  it('sends API values as plain data', () => {
    // An absolute path on this host: Windows gives a rooted path without a drive the current drive
    const [path, uri] = process.platform === 'win32'
      ? ['C:\\a b\\c.txt', 'file:///C:/a%20b/c.txt']
      : ['/a b/c.txt', 'file:///a%20b/c.txt']
    expect(toWire({ uri: Uri.file(path), range: new Range(0, 1, 2, 3), fn: () => 1 })).toEqual({
      uri,
      range: { start: { line: 0, character: 1 }, end: { line: 2, character: 3 } },
    })
  })

  it('parses manifests with NLS placeholders', () => {
    const files = demoExtensionFiles()
    const read = parseExtensionManifest(JSON.parse(files['package.json']!), JSON.parse(files['package.nls.json']!))
    expect(read.ok && read.manifest.displayName).toBe('Demo Language')
  })
})
