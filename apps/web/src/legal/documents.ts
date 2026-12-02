/**
 * The legal texts of the web app (OPS-14, #475): one Markdown file per page in this folder, `apps/web/src/legal/<document>.md`,
 * shown at `/legal/<document>` without signing in. Each file starts with its front matter:
 *
 *   ---
 *   title: Terms of service
 *   version: 2026-12-02            the date it takes effect (for a page nobody accepts: when it last changed)
 *   requiresReacceptance: true     for the three accepted documents, as LEGAL_VERSIONS says; false for the others
 *   draft: true                    shows "Draft, not yet reviewed" until counsel signs the version off
 *   ---
 *
 * `legalDocumentProblems` lists what is wrong with the set (a missing or unknown file, front matter that does not
 * parse, a version or `requiresReacceptance` that differs from LEGAL_VERSIONS in @nexgile/platform-client, Markdown the
 * pages cannot show, a published text that still holds a `[TBD: …]` placeholder, a subprocessor table that differs from
 * docs/privacy/subprocessors.md), and the web build fails on any of them (build/legal-documents.ts). How to publish a new
 * version: docs/legal/publishing.md.
 */
import { ACCEPTED_DOCUMENTS, currentLegalVersion, isAcceptedDocument, LEGAL_DOCUMENTS, LEGAL_VERSION_PATTERN, LEGAL_VERSIONS, type LegalDocument, type LegalVersion, type AcceptedDocument } from '@nexgile/platform-client'
import { markdownProblems, parseMarkdown, type Block } from './markdown'

export interface LegalFrontMatter {
  title: string
  version: string
  requiresReacceptance: boolean
  draft: boolean
}

/** A page as the web app shows it (the virtual module `virtual:nexgile-legal-documents` holds the seven). */
export interface LegalPageData extends LegalFrontMatter {
  document: LegalDocument
  blocks: Block[]
}

export type LegalPages = Record<LegalDocument, LegalPageData>

/** A file the notices page shows: its address in the build (`/LICENSE.txt`, …) and its text. */
export interface NoticeText {
  file: string
  text: string
}

/** What `virtual:nexgile-legal-documents` holds: the pages (the development server leaves out one it cannot read) and the notices. */
export interface LegalModule {
  pages: Partial<LegalPages>
  /** LICENSE, NOTICE and TRADEMARK.md as the build writes them; the third-party list is too large and is linked instead. */
  notices: NoticeText[]
}

/** Where the texts are, relative to the repository root. */
export const LEGAL_TEXTS_DIR = 'apps/web/src/legal'
/** The subprocessor register the public list is published from (OPS-07). */
export const SUBPROCESSOR_REGISTER = 'docs/privacy/subprocessors.md'
/** Rewrites the subprocessor table of subprocessors.md from the register. */
export const PUBLISH_SUBPROCESSORS_COMMAND = 'bun apps/web/scripts/publish-subprocessors.ts'

/** A part of a draft still to be decided (counsel's or Aryan's): never in a published text. */
export const PLACEHOLDER = /\[TBD:[^\]]*\]/

const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n?/
const KEYS = ['title', 'version', 'requiresReacceptance', 'draft'] as const

/** The front matter and the body of a text, or the problems of its front matter. */
export function readLegalText(source: string): { meta?: LegalFrontMatter; body: string; problems: string[]; bodyStart: number } {
  const text = source.replace(/\r\n?/g, '\n')
  const match = FRONT_MATTER.exec(text)
  if (!match) return { body: text, bodyStart: 0, problems: ['no front matter (a "---" line, title, version, requiresReacceptance and draft, then "---")'] }
  const problems: string[] = []
  const values: Record<string, string> = {}
  for (const line of match[1]!.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const pair = /^([A-Za-z]+):\s*(.*?)\s*$/.exec(line)
    if (!pair) {
      problems.push(`front matter: cannot read "${line}"`)
      continue
    }
    const [, key, raw] = pair as unknown as [string, string, string]
    if (!(KEYS as readonly string[]).includes(key)) problems.push(`front matter: unknown key "${key}"`)
    else if (key in values) problems.push(`front matter: "${key}" twice`)
    else values[key] = raw.replace(/^(['"])(.*)\1$/, '$2')
  }
  const flag = (key: 'requiresReacceptance' | 'draft'): boolean => {
    if (values[key] === 'true') return true
    if (values[key] !== 'false') problems.push(`front matter: ${key} must be true or false${values[key] === undefined ? ' (missing)' : `, not "${values[key]}"`}`)
    return false
  }
  if (!values.title) problems.push('front matter: no title')
  if (!values.version || !LEGAL_VERSION_PATTERN.test(values.version)) problems.push(`front matter: version must be a date, YYYY-MM-DD${values.version ? `, not "${values.version}"` : ' (missing)'}`)
  const meta = { title: values.title ?? '', version: values.version ?? '', requiresReacceptance: flag('requiresReacceptance'), draft: flag('draft') }
  // The lines before the body, so that a problem names the line of the file
  const bodyStart = match[0].split('\n').length - (match[0].endsWith('\n') ? 1 : 0)
  return { meta, body: text.slice(match[0].length), problems, bodyStart }
}

export interface LegalCheckOptions {
  versions?: Record<AcceptedDocument, readonly LegalVersion[]>
  /** docs/privacy/subprocessors.md, to compare the published table with (left out: not compared). */
  subprocessorRegister?: string
}

/** Everything wrong with the set of texts (`sources`: file name without `.md` → its content), as `<file>: …`. */
export function legalDocumentProblems(sources: Readonly<Record<string, string>>, options: LegalCheckOptions = {}): string[] {
  const versions = options.versions ?? LEGAL_VERSIONS
  const problems: string[] = []
  const at = (name: string) => `${LEGAL_TEXTS_DIR}/${name}.md`
  for (const name of Object.keys(sources)) {
    if (!(LEGAL_DOCUMENTS as readonly string[]).includes(name)) problems.push(`${at(name)}: not a legal page (the pages are ${LEGAL_DOCUMENTS.join(', ')})`)
  }
  for (const document of LEGAL_DOCUMENTS) {
    const source = sources[document]
    if (source === undefined) {
      problems.push(`${at(document)}: missing`)
      continue
    }
    const { meta, body, problems: own, bodyStart } = readLegalText(source)
    problems.push(...own.map((p) => `${at(document)}: ${p}`))
    problems.push(...markdownProblems(body).map((p) => `${at(document)}: ${p.replace(/^line (\d+)/, (_, n: string) => `line ${Number(n) + bodyStart}`)}`))
    if (body.trim() === '') problems.push(`${at(document)}: no text`)
    if (!meta) continue
    if (isAcceptedDocument(document)) {
      const current = currentLegalVersion(document, versions)
      if (meta.version !== current.version || meta.requiresReacceptance !== current.requiresReacceptance) {
        problems.push(
          `${at(document)}: version ${meta.version} with requiresReacceptance ${meta.requiresReacceptance}, but LEGAL_VERSIONS (packages/platform-client/src/legal.ts) publishes ${current.version} with requiresReacceptance ${current.requiresReacceptance}: change both together`,
        )
      }
    } else if (meta.requiresReacceptance) {
      problems.push(`${at(document)}: requiresReacceptance true, but nobody accepts this page (only ${ACCEPTED_DOCUMENTS.join(', ')} are accepted)`)
    }
    if (!meta.draft) {
      for (const found of body.matchAll(new RegExp(PLACEHOLDER.source, 'g'))) {
        const line = body.slice(0, found.index).split('\n').length + bodyStart
        problems.push(`${at(document)}: line ${line}: "${found[0].replace(/\s+/g, ' ')}" in a text that is not a draft`)
      }
    }
  }
  if (options.subprocessorRegister !== undefined && sources.subprocessors !== undefined) {
    const problem = subprocessorTableProblem(sources.subprocessors, options.subprocessorRegister)
    if (problem) problems.push(`${at('subprocessors')}: ${problem}`)
  }
  return problems
}

/** The seven pages, parsed; throws with every problem when the set has any. */
export function legalPages(sources: Readonly<Record<string, string>>, options: LegalCheckOptions = {}): LegalPages {
  const problems = legalDocumentProblems(sources, options)
  if (problems.length > 0) throw new Error(`The legal pages cannot be built:\n  ${problems.join('\n  ')}`)
  const pages = {} as LegalPages
  for (const document of LEGAL_DOCUMENTS) {
    const { meta, body } = readLegalText(sources[document]!)
    pages[document] = { document, ...meta!, blocks: parseMarkdown(body) }
  }
  return pages
}

// The subprocessor list (OPS-07's register, published here)

export const REGISTER_START = '<!-- register:start -->'
export const REGISTER_END = '<!-- register:end -->'
/** The register's columns that are for Nexgile's engineers, not for customers. */
const INTERNAL_COLUMNS = new Set(['Client in the code'])

const tableCells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())

/**
 * A cell as the public page shows it: a bracketed link to a page of the repository and a bracketed issue id (`(PLT-12)`,
 * `(OPS-07 step 7)`) go, another link to the repository becomes its text, links to `https:` stay.
 */
const publicCell = (cell: string): string =>
  cell
    .replace(/\s*\(\[[^\]]+\]\((?!https:\/\/)[^)\s]+\)\)/g, '')
    .replace(/\s*\((?:[A-Z]{2,4}-\d+)[^()]*\)/g, '')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (link, text: string, href: string) => (/^https:\/\//i.test(href) ? link : text))

/**
 * The table of "## The register" in docs/privacy/subprocessors.md as the public page shows it: without the internal
 * columns, and with the repository's own links reduced to their text.
 */
export function subprocessorTable(register: string): string {
  const lines = register.replace(/\r\n?/g, '\n').split('\n')
  const heading = lines.findIndex((line) => /^##\s+The register\s*$/.test(line))
  if (heading < 0) throw new Error(`${SUBPROCESSOR_REGISTER} has no "## The register" section`)
  const start = lines.findIndex((line, i) => i > heading && line.trimStart().startsWith('|'))
  if (start < 0) throw new Error(`${SUBPROCESSOR_REGISTER}: "## The register" has no table`)
  const rows: string[][] = []
  for (let i = start; i < lines.length && lines[i]!.trimStart().startsWith('|'); i++) rows.push(tableCells(lines[i]!))
  const header = rows[0]!
  const keep = header.map((name, i) => (INTERNAL_COLUMNS.has(name) ? -1 : i)).filter((i) => i >= 0)
  return rows
    .map((row, r) => `| ${keep.map((i) => (r === 1 ? '---' : publicCell(row[i] ?? ''))).join(' | ')} |`)
    .join('\n')
}

/** The lines of subprocessors.md between the register markers, or null without them. */
export function publishedSubprocessorTable(page: string): string | null {
  const text = page.replace(/\r\n?/g, '\n')
  const start = text.indexOf(REGISTER_START)
  const end = text.indexOf(REGISTER_END)
  if (start < 0 || end < start) return null
  return text.slice(start + REGISTER_START.length, end).trim()
}

/** subprocessors.md with its table replaced by the register's. */
export function withSubprocessorTable(page: string, register: string): string {
  const text = page.replace(/\r\n?/g, '\n')
  const start = text.indexOf(REGISTER_START)
  const end = text.indexOf(REGISTER_END)
  if (start < 0 || end < start) throw new Error(`subprocessors.md has no ${REGISTER_START} … ${REGISTER_END} lines`)
  return `${text.slice(0, start + REGISTER_START.length)}\n${subprocessorTable(register)}\n${text.slice(end)}`
}

function subprocessorTableProblem(page: string, register: string): string | null {
  const published = publishedSubprocessorTable(page)
  if (published === null) return `no ${REGISTER_START} … ${REGISTER_END} lines around the table`
  if (published !== subprocessorTable(register)) {
    return `the table differs from ${SUBPROCESSOR_REGISTER}: run \`${PUBLISH_SUBPROCESSORS_COMMAND}\`, set the page's version to today and publish it as docs/legal/publishing.md says`
  }
  return null
}
