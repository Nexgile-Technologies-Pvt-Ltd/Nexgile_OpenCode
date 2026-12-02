/**
 * The legal pages' texts (OPS-14, #475): `virtual:nexgile-legal-documents` is the seven texts of `src/legal/*.md`, read
 * and checked (src/legal/documents.ts), as the `LegalPages` that `LegalPage.tsx` shows, and the texts of LICENSE, NOTICE
 * and TRADEMARK.md that `/legal/notices` shows (the files the build also writes beside the page, WEB_NOTICE_FILES; the
 * page links THIRD_PARTY_LICENSES.txt, which is written after the bundle and is too large to show). The page set is checked when the
 * build starts: a missing text, a version that differs from LEGAL_VERSIONS, Markdown the pages cannot show, a `[TBD: …]`
 * left in a published text or a subprocessor table that differs from docs/privacy/subprocessors.md fails `vite build`
 * with the list of problems. The development server warns instead, and shows the texts it can read; editing a text
 * reloads the page.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Plugin } from 'vite'
import { LEGAL_DOCUMENTS } from '@nexgile/platform-client'
import { legalDocumentProblems, legalPages, LEGAL_TEXTS_DIR, readLegalText, SUBPROCESSOR_REGISTER, type LegalModule, type LegalPages, type NoticeText } from '../src/legal/documents'
import { parseMarkdown } from '../src/legal/markdown'
import { WEB_NOTICE_FILES } from '../vite-plugins/third-party-licenses'

export const LEGAL_DOCUMENTS_MODULE = 'virtual:nexgile-legal-documents'
const RESOLVED = `\0${LEGAL_DOCUMENTS_MODULE}`

const REPO_ROOT = resolve(__dirname, '../../..')

export interface LegalDocumentsOptions {
  /** The repository root (tests pass a fixture). */
  root?: string
}

/** The texts of the folder: file name without `.md` → content. */
export function readLegalSources(root: string = REPO_ROOT): Record<string, string> {
  const dir = join(root, LEGAL_TEXTS_DIR)
  return Object.fromEntries(
    readdirSync(dir)
      .filter((file) => file.endsWith('.md'))
      .map((file) => [file.slice(0, -'.md'.length), readFileSync(join(dir, file), 'utf8')]),
  )
}

/** The problems of the page set at `root` (see the file comment). */
export function legalBuildProblems(root: string = REPO_ROOT): string[] {
  const register = join(root, SUBPROCESSOR_REGISTER)
  return legalDocumentProblems(readLegalSources(root), { subprocessorRegister: existsSync(register) ? readFileSync(register, 'utf8') : '' })
}

/** The repository files of WEB_NOTICE_FILES, under the names the build gives them. */
export function noticeTexts(root: string = REPO_ROOT): NoticeText[] {
  return Object.entries(WEB_NOTICE_FILES).flatMap(([file, source]) => (source ? [{ file: `/${file}`, text: readFileSync(join(root, source), 'utf8') }] : []))
}

/** The development server's pages: what it can read, even with problems (they are warned about). */
function lenientPages(sources: Record<string, string>): Partial<LegalPages> {
  const pages: Partial<LegalPages> = {}
  for (const document of LEGAL_DOCUMENTS) {
    const source = sources[document]
    if (source === undefined) continue
    const { meta, body } = readLegalText(source)
    if (meta) pages[document] = { document, ...meta, blocks: parseMarkdown(body) }
  }
  return pages
}

export function webLegalDocuments(options: LegalDocumentsOptions = {}): Plugin {
  const root = options.root ?? REPO_ROOT
  let command: 'build' | 'serve' = 'build'
  return {
    name: 'nexgile:web-legal-documents',
    configResolved(config) {
      command = config.command
    },
    buildStart() {
      const problems = legalBuildProblems(root)
      if (problems.length === 0) return
      const message = `The legal pages have problems (src/legal/documents.ts):\n  ${problems.join('\n  ')}`
      if (command === 'build') this.error(message)
      else this.warn(message)
    },
    resolveId(id) {
      return id === LEGAL_DOCUMENTS_MODULE ? RESOLVED : null
    },
    load(id) {
      if (id !== RESOLVED) return null
      const dir = join(root, LEGAL_TEXTS_DIR)
      for (const document of LEGAL_DOCUMENTS) this.addWatchFile(join(dir, `${document}.md`))
      for (const source of Object.values(WEB_NOTICE_FILES)) if (source) this.addWatchFile(join(root, source))
      const sources = readLegalSources(root)
      const legal: LegalModule = { pages: command === 'build' ? legalPages(sources) : lenientPages(sources), notices: noticeTexts(root) }
      return `export default ${JSON.stringify(legal)}`
    },
  }
}
