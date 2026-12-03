/**
 * OPS-14 (#475): the legal pages' Vite plugin (../legal-documents.ts) on a copy of the repository's texts. `vite build`
 * fails when the page set has a problem (here: a text removed, and a version that differs from LEGAL_VERSIONS), with
 * every problem listed; the development server warns and serves what it can read; the virtual module holds the seven
 * pages and the texts of LICENSE, NOTICE and TRADEMARK.md.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { LEGAL_DOCUMENTS } from '@nexgile/platform-client'
import type { LegalModule } from '../../src/legal/documents'
import { LEGAL_DOCUMENTS_MODULE, legalBuildProblems, webLegalDocuments } from '../legal-documents'

const REPO = resolve(import.meta.dir, '../../../..')
let root: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nexgile-legal-'))
  cpSync(join(REPO, 'apps/web/src/legal'), join(root, 'apps/web/src/legal'), { recursive: true, filter: (path) => !path.includes('__tests__') })
  mkdirSync(join(root, 'docs/privacy'), { recursive: true })
  cpSync(join(REPO, 'docs/privacy/subprocessors.md'), join(root, 'docs/privacy/subprocessors.md'))
  for (const file of ['LICENSE', 'NOTICE', 'TRADEMARK.md']) cpSync(join(REPO, file), join(root, file))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

type Hooks = {
  configResolved: (config: { command: 'build' | 'serve' }) => void
  buildStart: (this: { error: (message: string) => never; warn: (message: string) => void }) => void
  resolveId: (id: string) => string | null
  load: (this: { addWatchFile: (file: string) => void }, id: string) => string | null
}

function run(command: 'build' | 'serve') {
  const plugin = webLegalDocuments({ root }) as unknown as Plugin & Hooks
  plugin.configResolved({ command })
  const warnings: string[] = []
  const watched: string[] = []
  const start = () =>
    plugin.buildStart.call({
      error: (message: string) => {
        throw new Error(message)
      },
      warn: (message: string) => void warnings.push(message),
    })
  const load = (): LegalModule => {
    const id = plugin.resolveId(LEGAL_DOCUMENTS_MODULE)!
    const code = plugin.load.call({ addWatchFile: (file: string) => void watched.push(file) }, id)!
    return JSON.parse(code.replace(/^export default /, '')) as LegalModule
  }
  return { start, load, warnings, watched, plugin }
}

describe('the legal pages plugin', () => {
  test("the repository's texts build: seven pages and three notice texts, each file watched", () => {
    expect(legalBuildProblems(root)).toEqual([])
    const { start, load, watched, plugin } = run('build')
    start()
    const legal = load()
    expect(Object.keys(legal.pages).sort()).toEqual([...LEGAL_DOCUMENTS].sort())
    expect(legal.notices.map((notice) => notice.file)).toEqual(['/LICENSE.txt', '/NOTICE.txt', '/TRADEMARK.txt'])
    expect(legal.notices[1]!.text).toBe(readFileSync(join(REPO, 'NOTICE'), 'utf8'))
    expect(legal.notices[1]!.text).toContain('Craft Agents')
    expect(watched.length).toBe(LEGAL_DOCUMENTS.length + 3)
    expect(plugin.resolveId('something-else')).toBeNull()
  })

  test('a missing text and a version that differs from LEGAL_VERSIONS fail the build, every problem listed', () => {
    rmSync(join(root, 'apps/web/src/legal/cookies.md'))
    const terms = join(root, 'apps/web/src/legal/terms.md')
    writeFileSync(terms, readFileSync(terms, 'utf8').replace(/^version: .*$/m, 'version: 2027-01-01'))
    const { start, load } = run('build')
    expect(start).toThrow('The legal pages have problems')
    expect(start).toThrow('apps/web/src/legal/cookies.md: missing')
    expect(start).toThrow('apps/web/src/legal/terms.md: version 2027-01-01 with requiresReacceptance true, but LEGAL_VERSIONS')
    expect(load).toThrow('apps/web/src/legal/cookies.md: missing')
  })

  test('the development server warns and serves the pages it can read', () => {
    rmSync(join(root, 'apps/web/src/legal/cookies.md'))
    const { start, load, warnings } = run('serve')
    start()
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('apps/web/src/legal/cookies.md: missing')
    expect(Object.keys(load().pages)).not.toContain('cookies')
    expect(Object.keys(load().pages)).toContain('terms')
  })
})
