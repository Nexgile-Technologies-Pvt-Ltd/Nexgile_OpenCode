/**
 * Language servers end to end in the main process: the real typescript-language-server shipped
 * with the app (on Node.js from PATH), and Pyright when it is installed. Each suite is skipped when
 * what it needs is missing.
 */
import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LspFileDiagnostics, LspServerStatus } from '@nexgile/shared/protocol'
import { findOnPath } from '../../debug/runtimes'
import { LspManager } from '../lsp-manager'
import { findPackageDir, resolveServerSpecs, type LanguageServerSpec } from '../servers'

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
    this.manager = new LspManager({ resolveServers: resolve, idleStopMs })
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
    manager.didChange(dir, file, 2, [{ range: { startLine: 1, startColumn: 23, endLine: 1, endColumn: 30 }, text: '3' }])
    await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics.length === 0, 'the error to clear')

    // Breaking it again with a whole-text change
    manager.didChange(dir, file, 3, [{ text: 'const count: number = 3\ncount.nope()\n' }])
    const again = await recorder.waitFor(() => recorder!.latest(file, 'typescript')?.diagnostics[0], 'the new error')
    expect(again.line).toBe(2)
    expect(again.message).toContain("Property 'nope' does not exist")

    // The folder's state lists the server and the file's diagnostics
    const state = manager.getState(dir)
    expect(state.servers.map(s => [s.serverId, s.state])).toEqual([['typescript', 'running']])
    expect(state.diagnostics.map(d => d.path)).toEqual([file])
    expect(manager.getState('/elsewhere').servers).toEqual([])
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
