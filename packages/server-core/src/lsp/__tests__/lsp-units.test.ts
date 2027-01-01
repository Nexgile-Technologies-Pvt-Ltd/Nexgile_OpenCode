import { describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { FramedMessageReader, StreamMessageTransport, encodeFramedMessage } from '../../debug/dap-protocol'
import { JsonRpcConnection, type JsonRpcMessage } from '../jsonrpc'
import { featuresOf, joinAnswers, toAnswer, toNames, toFileEdits, toWireRequest } from '../features'
import { lastWords, settingsSection, toDiagnostic } from '../language-server'
import { fileUri, uriToPath } from '../uri'
import { DOCUMENT_TOO_LARGE, exceedsBytes, LspManager } from '../lsp-manager'
import { customServer, lspLanguageId, resolveServerSpecs, serverHandles, typescriptOptions } from '../servers'
import { applyContentChanges, offsetAt } from '../text-document'

/** A connection whose other end (the "server") is driven by the test. */
function pair() {
  const toServer = new PassThrough()
  const toClient = new PassThrough()
  const connection = new JsonRpcConnection(new StreamMessageTransport<JsonRpcMessage>(toClient, toServer), 200)
  const reader = new FramedMessageReader<JsonRpcMessage>()
  const received: JsonRpcMessage[] = []
  toServer.on('data', chunk => received.push(...reader.push(chunk)))
  const send = (message: object) => toClient.write(encodeFramedMessage({ jsonrpc: '2.0', ...message }))
  const flush = () => new Promise(resolve => setTimeout(resolve, 10))
  return { connection, received, send, flush, toClient }
}

describe('JsonRpcConnection', () => {
  it('matches responses to requests and reports errors', async () => {
    const { connection, received, send, flush } = pair()
    const first = connection.request('initialize', { a: 1 })
    const second = connection.request('shutdown')
    await flush()
    expect(received.map(m => [m.id, m.method])).toEqual([[1, 'initialize'], [2, 'shutdown']])
    send({ id: 2, error: { code: -32600, message: 'nope' } })
    send({ id: 1, result: { capabilities: {} } })
    expect(await first).toEqual({ capabilities: {} })
    await expect(second).rejects.toThrow('nope')
  })

  it('times out unanswered requests', async () => {
    const { connection } = pair()
    await expect(connection.request('slow')).rejects.toThrow('did not answer "slow" in time')
  })

  it('delivers notifications and answers server requests', async () => {
    const { connection, received, send, flush } = pair()
    const notes: Array<[string, unknown]> = []
    connection.onNotification((method, params) => notes.push([method, params]))
    connection.onRequest((method, params) => {
      if (method === 'workspace/configuration') return [(params as { items: unknown[] }).items.length]
      throw Object.assign(new Error('unknown'), { code: -32601 })
    })
    send({ method: 'textDocument/publishDiagnostics', params: { uri: 'file:///a', diagnostics: [] } })
    send({ id: 'x1', method: 'workspace/configuration', params: { items: [{}, {}] } })
    send({ id: 'x2', method: 'something/else' })
    await flush()
    expect(notes).toEqual([['textDocument/publishDiagnostics', { uri: 'file:///a', diagnostics: [] }]])
    expect(received).toContainEqual({ jsonrpc: '2.0', id: 'x1', result: [2] })
    expect(received).toContainEqual({ jsonrpc: '2.0', id: 'x2', error: { code: -32601, message: 'unknown' } })
  })

  it('fails pending requests when the stream ends', async () => {
    const { connection, toClient } = pair()
    const pending = connection.request('initialize', undefined, 0)
    toClient.end()
    await expect(pending).rejects.toThrow('stopped')
    expect(connection.isClosed).toBe(true)
    await expect(connection.request('again')).rejects.toThrow('has stopped')
  })
})

describe('text documents', () => {
  it('finds offsets by line and column, clamped to the line', () => {
    const text = 'ab\ncdef\n'
    expect(offsetAt(text, 1, 1)).toBe(0)
    expect(offsetAt(text, 2, 3)).toBe(5)
    expect(offsetAt(text, 2, 99)).toBe(7)
    expect(offsetAt(text, 9, 1)).toBe(text.length)
  })

  it('applies edits in order, and whole-text replacements', () => {
    let text = 'const a = 1\nconst b = 2\n'
    text = applyContentChanges(text, [
      { range: { startLine: 2, startColumn: 11, endLine: 2, endColumn: 12 }, text: '20' },
      { range: { startLine: 1, startColumn: 7, endLine: 1, endColumn: 8 }, text: 'alpha' },
    ])
    expect(text).toBe('const alpha = 1\nconst b = 20\n')
    // A multi-line insert, then deleting across lines
    text = applyContentChanges(text, [{ range: { startLine: 1, startColumn: 16, endLine: 1, endColumn: 16 }, text: '\n// note' }])
    expect(text).toBe('const alpha = 1\n// note\nconst b = 20\n')
    text = applyContentChanges(text, [{ range: { startLine: 1, startColumn: 16, endLine: 2, endColumn: 8 }, text: '' }])
    expect(text).toBe('const alpha = 1\nconst b = 20\n')
    expect(applyContentChanges(text, [{ text: 'new' }])).toBe('new')
  })
})

describe('diagnostics from the wire', () => {
  it('converts positions to 1-based and maps severities, codes and tags', () => {
    expect(toDiagnostic({ range: { start: { line: 0, character: 6 }, end: { line: 0, character: 11 } }, severity: 1, code: 2322, source: 'typescript', message: 'bad' }))
      .toEqual({ line: 1, column: 7, endLine: 1, endColumn: 12, severity: 'error', code: '2322', source: 'typescript', message: 'bad' })
    expect(toDiagnostic({ range: { start: { line: 3, character: 0 }, end: { line: 3, character: 1 } }, severity: 4, message: 'unused', tags: [1, 2] }))
      .toMatchObject({ line: 4, severity: 'hint', unnecessary: true, deprecated: true })
    expect(toDiagnostic({ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, message: 'no severity' }).severity).toBe('error')
    expect(toDiagnostic({ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, severity: 3, message: 'i' }).severity).toBe('info')
  })

  it('turns file URIs into paths and back', () => {
    // File paths of the system the app runs on: a Windows path has a drive.
    const windows = process.platform === 'win32'
    const path = windows ? 'C:\\tmp\\a b\\c.ts' : '/tmp/a b/c.ts'
    expect(uriToPath(fileUri(path))).toBe(path)
    expect(fileUri(path)).toBe(windows ? 'file:///C:/tmp/a%20b/c.ts' : 'file:///tmp/a%20b/c.ts')
    // Servers may send a lower-case drive letter; paths come back with the upper-case one.
    if (windows) expect(uriToPath('file:///c:/tmp/a%20b/c.ts')).toBe(path)
    expect(uriToPath('untitled:Untitled-1')).toBeNull()
  })

  it('answers configuration sections from nested settings', () => {
    const settings = { python: { analysis: { diagnosticMode: 'workspace' } } }
    expect(settingsSection(settings, 'python.analysis')).toEqual({ diagnosticMode: 'workspace' })
    expect(settingsSection(settings, 'python.analysis.diagnosticMode')).toBe('workspace')
    expect(settingsSection(settings, 'pyright')).toBeUndefined()
    expect(settingsSection(settings, undefined)).toBe(settings)
    expect(settingsSection(undefined, 'python')).toBeUndefined()
  })
})

describe('server definitions', () => {
  const context = {
    enabled: true,
    custom: [],
    findPackage: (name: string) => (name === 'typescript-language-server' ? '/app/node_modules/typescript-language-server' : name === 'typescript' ? '/app/node_modules/typescript' : null),
    nodeRuntime: { command: '/app/electron', env: { ELECTRON_RUN_AS_NODE: '1' } },
    findOnPath: (command: string) => (command === 'pylsp' ? '/usr/bin/pylsp' : null),
    isFolderTrusted: () => false,
  }

  it('has TypeScript and the first Python server found on PATH', () => {
    const specs = resolveServerSpecs(context)
    expect(specs.map(s => s.id)).toEqual(['typescript', 'python'])
    const [ts, py] = specs
    // cli.mjs doesn't exist at the fake path, so it is reported as missing
    expect(ts!.command).toBeNull()
    expect(ts!.unavailable).toContain('typescript-language-server')
    expect(py).toMatchObject({ command: '/usr/bin/pylsp', args: [], name: 'Python (Python LSP Server)' })
  })

  it('runs a folder\'s own TypeScript only when the folder is trusted', () => {
    expect(typescriptOptions('/app/typescript/lib', true)).toEqual({ tsserver: { fallbackPath: '/app/typescript/lib', useSyntaxServer: 'never' }, disableAutomaticTypingAcquisition: true })
    expect(typescriptOptions('/app/typescript/lib', false)).toEqual({ tsserver: { path: '/app/typescript/lib', useSyntaxServer: 'never' }, disableAutomaticTypingAcquisition: true })
  })

  it('caps the TypeScript server\'s heap when asked (the cloud runner\'s 2048 MiB), and only then', () => {
    expect(typescriptOptions('/app/typescript/lib', false, 2048)).toEqual({ tsserver: { path: '/app/typescript/lib', useSyntaxServer: 'never' }, disableAutomaticTypingAcquisition: true, maxTsServerMemory: 2048 })
    expect(typescriptOptions(null, true, 2048)).toEqual({ tsserver: { useSyntaxServer: 'never' }, disableAutomaticTypingAcquisition: true, maxTsServerMemory: 2048 })
    const dir = mkdtempSync(join(tmpdir(), 'nx-tsls-'))
    try {
      mkdirSync(join(dir, 'typescript-language-server', 'lib'), { recursive: true })
      writeFileSync(join(dir, 'typescript-language-server', 'lib', 'cli.mjs'), '')
      const findPackage = (name: string) => (name === 'typescript-language-server' ? join(dir, 'typescript-language-server') : null)
      const [capped] = resolveServerSpecs({ ...context, findPackage, maxTsServerMemory: 2048 })
      expect(capped!.initializationOptionsFor!('/w')).toEqual({ tsserver: { useSyntaxServer: 'never' }, disableAutomaticTypingAcquisition: true, maxTsServerMemory: 2048 })
      const [desktop] = resolveServerSpecs({ ...context, findPackage })
      expect(desktop!.initializationOptionsFor!('/w')).toEqual({ tsserver: { useSyntaxServer: 'never' }, disableAutomaticTypingAcquisition: true })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('says how to install a Python server when none is found', () => {
    const [, py] = resolveServerSpecs({ ...context, findOnPath: () => null })
    expect(py!.command).toBeNull()
    expect(py!.unavailable).toContain('pip install pyright')
  })

  it('adds servers from the settings, which can replace a built-in one', () => {
    const specs = resolveServerSpecs({
      ...context,
      findOnPath: (command: string) => `/usr/bin/${command}`,
      custom: [
        { command: 'rust-analyzer', languages: ['rust'], extensions: ['rs'] },
        { id: 'python', name: 'Ruff', command: 'ruff', args: ['server'], languages: ['python'] },
      ],
    })
    expect(specs.map(s => s.id)).toEqual(['typescript', 'rust-analyzer', 'python'])
    expect(specs[1]).toMatchObject({ name: 'rust-analyzer', command: '/usr/bin/rust-analyzer', extensions: ['.rs'] })
    expect(specs[2]).toMatchObject({ name: 'Ruff', command: '/usr/bin/ruff', args: ['server'] })
    expect(resolveServerSpecs({ ...context, enabled: false })).toEqual([])
  })

  it('reports a custom command that is not installed', () => {
    expect(customServer({ command: 'nope-ls', extensions: ['.x'] }, () => null)).toMatchObject({ id: 'nope-ls', command: null, unavailable: 'nope-ls was not found' })
    expect(customServer({ command: '/does/not/exist/ls', extensions: ['.x'] }, () => '/usr/bin/x').command).toBeNull()
  })

  it('matches files by language or extension, and names the language the server expects', () => {
    const spec = customServer({ command: 'x', languages: ['rust'], extensions: ['.rs'] }, () => '/x')
    expect(serverHandles(spec, 'rust', '/a/b.txt')).toBe(true)
    expect(serverHandles(spec, 'plaintext', '/a/B.RS')).toBe(true)
    expect(serverHandles(spec, 'plaintext', '/a/b.ts')).toBe(false)
    expect(lspLanguageId('typescript', '/a/view.tsx')).toBe('typescriptreact')
    expect(lspLanguageId('javascript', '/a/view.jsx')).toBe('javascriptreact')
    expect(lspLanguageId('typescript', '/a/x.ts')).toBe('typescript')
    expect(lspLanguageId('plaintext', '/a/x.mts')).toBe('typescript')
    expect(lspLanguageId('python', '/a/x.py')).toBe('python')
  })
})

describe('the document size limit (RUN-13: the runner\'s 5 MiB)', () => {
  it('exceedsBytes counts bytes of UTF-8, not characters', () => {
    expect(exceedsBytes('', 0)).toBe(false)
    expect(exceedsBytes('abc', 3)).toBe(false)
    expect(exceedsBytes('abcd', 3)).toBe(true)
    expect(exceedsBytes('é', 1)).toBe(true)
    expect(exceedsBytes('é', 2)).toBe(false)
    expect(exceedsBytes('€'.repeat(10), 30)).toBe(false)
    expect(exceedsBytes('€'.repeat(10), 29)).toBe(true)
    expect(exceedsBytes('😀', 3)).toBe(true)
    expect(exceedsBytes('😀', 4)).toBe(false)
  })

  const manager = (maxDocumentBytes?: number) => new LspManager({ resolveServers: () => [], ...(maxDocumentBytes !== undefined ? { maxDocumentBytes } : {}) })
  const doc = (text: string) => ({ root: '/w', path: '/w/a.md', languageId: 'markdown', version: 1, text })

  it('refuses a larger open, and a change that would grow past it leaves the document as it was', () => {
    const m = manager(8)
    expect(() => m.didOpen('c1', doc('123456789'))).toThrow(DOCUMENT_TOO_LARGE)
    expect(() => m.didOpen('c1', doc('éééé€'))).toThrow(DOCUMENT_TOO_LARGE)
    m.didOpen('c1', doc('12345678'))
    expect(() => m.didChange('c1', '/w', '/w/a.md', 2, [{ range: { startLine: 1, startColumn: 9, endLine: 1, endColumn: 9 }, text: '9' }])).toThrow(DOCUMENT_TOO_LARGE)
    // Two changes that end within the limit pass, though the first alone would not
    m.didChange('c1', '/w', '/w/a.md', 3, [{ range: { startLine: 1, startColumn: 9, endLine: 1, endColumn: 9 }, text: '9' }, { range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 2 }, text: '' }])
    // Unchanged by the refused change: replacing columns 1 to 9 (the 8 characters) leaves only the new text
    m.didChange('c1', '/w', '/w/a.md', 4, [{ range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 9 }, text: 'short' }])
    expect(() => m.didChange('c1', '/w', '/w/a.md', 5, [{ range: { startLine: 1, startColumn: 6, endLine: 1, endColumn: 6 }, text: '!!!!' }])).toThrow(DOCUMENT_TOO_LARGE)
    m.didChange('c1', '/w', '/w/a.md', 6, [{ range: { startLine: 1, startColumn: 6, endLine: 1, endColumn: 6 }, text: '!!!' }])
  })

  it('has no limit on the desktop', () => {
    const m = manager()
    m.didOpen('c1', doc('x'.repeat(6 * 1024 * 1024)))
  })
})

describe('what the editor asks a server', () => {
  const wire = (line: number, from: number, to: number) => ({ start: { line, character: from }, end: { line, character: to } })
  const main = join(tmpdir(), 'main.go')
  const other = join(tmpdir(), 'other file.go')

  it('knows what a server can do from its capabilities, also when they are options', () => {
    expect(featuresOf({ definitionProvider: true, referencesProvider: false, renameProvider: { prepareProvider: true }, hoverProvider: {} })).toEqual(['definition', 'rename', 'hover'])
    expect(featuresOf(undefined)).toEqual([])
  })

  it('counts places from 0 and asks for the declaration among the uses', () => {
    expect(toWireRequest({ root: '/r', path: main, feature: 'references', line: 3, column: 5 }, 'file:///m')).toEqual({
      method: 'textDocument/references',
      params: { textDocument: { uri: 'file:///m' }, position: { line: 2, character: 4 }, context: { includeDeclaration: true } },
    })
    expect(toWireRequest({ root: '/r', path: main, feature: 'format', tabSize: 2, insertSpaces: false }, 'file:///m')).toEqual({
      method: 'textDocument/formatting',
      params: { textDocument: { uri: 'file:///m' }, options: { tabSize: 2, insertSpaces: false } },
    })
  })

  it('asks nothing without a place, without a new name, or for something else', () => {
    expect(toWireRequest({ root: '/r', path: main, feature: 'definition' }, 'file:///m')).toBeNull()
    expect(toWireRequest({ root: '/r', path: main, feature: 'rename', line: 1, column: 1, newName: '' }, 'file:///m')).toBeNull()
    expect(toWireRequest({ root: '/r', path: main, feature: 'delete' as never, line: 1, column: 1 }, 'file:///m')).toBeNull()
  })

  it('reads one place, a list and links, and leaves out what is no file', () => {
    const place = { path: main, line: 1, column: 1, endLine: 1, endColumn: 5 }
    expect(toAnswer('definition', main, { uri: fileUri(main), range: wire(0, 0, 4) })).toEqual({ places: [place] })
    expect(toAnswer('definition', main, [{ targetUri: fileUri(main), targetRange: wire(0, 0, 90), targetSelectionRange: wire(0, 0, 4) }])).toEqual({ places: [place] })
    expect(toAnswer('references', main, [{ uri: 'jdt://contents/rt.jar/String.class', range: wire(0, 0, 4) }, { uri: fileUri(main), range: wire(0, 0, 4) }])).toEqual({ places: [place] })
    expect(toAnswer('definition', main, null)).toEqual({ places: [] })
  })

  it('reads a rename in both of its forms, the edits of one file together', () => {
    const files = [
      { path: main, edits: [{ line: 1, column: 1, endLine: 1, endColumn: 5, text: 'ship' }, { line: 3, column: 1, endLine: 3, endColumn: 5, text: 'ship' }] },
      { path: other, edits: [{ line: 2, column: 1, endLine: 2, endColumn: 5, text: 'ship' }] },
    ]
    const edits = [{ range: wire(0, 0, 4), newText: 'ship' }, { range: wire(2, 0, 4), newText: 'ship' }]
    const one = [{ range: wire(1, 0, 4), newText: 'ship' }]
    expect(toFileEdits({ changes: { [fileUri(main)]: edits, [fileUri(other)]: one } })).toEqual(files)
    expect(toFileEdits({ documentChanges: [
      { textDocument: { uri: fileUri(main) }, edits: [edits[0]!] },
      { textDocument: { uri: fileUri(other) }, edits: one },
      { textDocument: { uri: fileUri(main) }, edits: [edits[1]!] },
    ] })).toEqual(files)
    expect(toFileEdits(null)).toEqual([])
  })

  it('refuses a rename that wants to move a file, or to change what is no file', () => {
    expect(() => toFileEdits({ documentChanges: [{ kind: 'rename' }] })).toThrow('wants to rename files')
    expect(() => toFileEdits({ changes: { 'jdt://contents/rt.jar/String.class': [{ range: wire(0, 0, 4), newText: 'x' }] } })).toThrow('which is not a file')
  })

  it('names in sight come nearest first, with a short type, without keywords and snippets', () => {
    const items = [
      { label: 'window', kind: 6, sortText: '15' },
      { label: 'sum', kind: 6, sortText: '11', detail: 'const sum: number' },
      { label: 'return', kind: 14, sortText: '15' },
      { label: 'round', kind: 3, sortText: '11', labelDetails: { detail: '(value: number): number' } },
      { label: 'for', kind: 15 },
    ]
    expect(toNames({ isIncomplete: false, items }, 60)).toEqual(['sum: const sum: number', 'round(value: number): number', 'window'])
    expect(toNames(items, 1)).toEqual(['sum: const sum: number'])
    expect(toNames(null, 60)).toEqual([])
  })

  it('writes a hover as Markdown, plain text and code as they are', () => {
    expect(toAnswer('hover', main, { contents: { kind: 'markdown', value: '**quote**' }, range: wire(0, 0, 4) })).toEqual({ contents: ['**quote**'], range: { line: 1, column: 1, endLine: 1, endColumn: 5 } })
    expect(toAnswer('hover', main, { contents: ['note', { language: 'go', value: 'func quote()' }, ''] })).toEqual({ contents: ['note', '```go\nfunc quote()\n```'] })
    expect(toAnswer('hover', main, { contents: { kind: 'plaintext', value: 'a_b_c' } })).toEqual({ contents: ['```\na_b_c\n```'] })
    expect(toAnswer('hover', main, null)).toEqual({})
  })

  it('joins the answers of two servers: each place once, an error only when none knew anything', () => {
    const place = { path: main, line: 1, column: 1, endLine: 1, endColumn: 5 }
    expect(joinAnswers([{ places: [place] }, { places: [place, { ...place, line: 2 }] }, { error: 'busy' }])).toEqual({ places: [place, { ...place, line: 2 }] })
    expect(joinAnswers([{ error: 'busy' }, {}])).toEqual({ error: 'busy' })
    expect(joinAnswers([])).toEqual({})
  })
})

describe('lastWords', () => {
  const nodeWarnings = "(node:9) [UNDICI-EHPA] Warning: EnvHttpProxyAgent is experimental, expect them to change at any time.\n(Use `node --trace-warnings ...` to show where the warning was created)\n"

  it("leaves out what Node.js warns about itself: a server that was killed has no reason of its own", () => {
    expect(lastWords(nodeWarnings)).toBe('')
    expect(lastWords("(node:12) ExperimentalWarning: Type Stripping is an experimental feature\n")).toBe('')
  })

  it('keeps the reason that stands after them, without its stack trace', () => {
    expect(lastWords(`${nodeWarnings}Error: Cannot find module 'typescript'\n    at Module.load (node:internal:1:2)\n`)).toBe("Error: Cannot find module 'typescript'")
  })
})
