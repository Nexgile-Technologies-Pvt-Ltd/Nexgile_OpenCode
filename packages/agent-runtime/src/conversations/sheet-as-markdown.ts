/** What stood beside a conversation, in the Markdown file that a person takes along: a table as a table, a document as a quotation, and a text of code between fences that nothing in it can end. */
import { linesOf, type SheetData, type SheetKind, textOfSheet } from '@nexgile/agent-spec/sheets'
import type { WholeSheetView } from './types.ts'
import { inLine, quoted } from './words-of-others.ts'

interface Words {
  kind: Record<SheetKind, string>
  noName: string
  version: string
  byPerson: string
  from: (title: string, place: string | null, at: string) => string
  /** Behind a cell. */
  was: (before: string) => string
  nothing: string
  nothingBefore: string
  shows: string
}
const WORDS: Record<'en' | 'de', Words> = {
  en: {
    kind: { page: 'page', chart: 'chart', table: 'table', document: 'document', diagram: 'diagram', picture: 'picture', code: 'program text' }, noName: 'Without a name', version: 'version', byPerson: 'changed by hand',
    from: (title, place, at) => `From “${title}”${place === null ? '' : ` in ${place}`}, read on ${at}`, was: (before) => `by hand, before: ${before}`, nothing: '(There is nothing in it.)', nothingBefore: 'nothing', shows: 'The picture',
  },
  de: {
    kind: { page: 'Seite', chart: 'Diagramm', table: 'Tabelle', document: 'Dokument', diagram: 'Schaubild', picture: 'Bild', code: 'Programmtext' }, noName: 'Ohne Namen', version: 'Version', byPerson: 'von Hand geändert',
    from: (title, place, at) => `Aus „${title}“${place === null ? '' : ` in ${place}`}, gelesen am ${at}`, was: (before) => `von Hand, vorher: ${before}`, nothing: '(Darin steht nichts.)', nothingBefore: 'nichts', shows: 'Das Bild',
  },
}

export interface AsMarkdown {
  language: 'en' | 'de'
  moment(at: Date): string
  /** In the place of what nobody can read any more. */
  noText: string
}

/** Its heading, and everything that stands in it. */
export function sheetAsMarkdown({ title, kind, version, by, content }: Omit<WholeSheetView, 'versions'>, { language, moment, noText }: AsMarkdown): string[] {
  const words = WORDS[language]
  const heading = `### ${inLine(title ?? words.noName)} (${[words.kind[kind], `${words.version} ${version}`, ...(by === 'person' ? [words.byPerson] : [])].join(', ')})`
  if (content === null) return [heading, noText]
  if ('data' in content) {
    const sources = content.data.sources.map((one) => `- ${inLine(words.from(one.title, one.place, moment(new Date(one.at))))}`)
    return [heading, tableOf(content.data, words), ...(sources.length > 0 ? [sources.join('\n')] : [])]
  }
  if (content.kind === 'picture') return [heading, `${words.shows}: ${inLine(content.name)}`, ...(content.shows.trim() === '' ? [] : [quoted(content.shows)])]
  const text = textOfSheet(content) ?? ''
  if (text.trim() === '') return [heading, words.nothing]
  return [heading, content.kind === 'document' ? quoted(text) : fenced(text, content.kind === 'page' ? 'html' : content.kind === 'diagram' ? 'mermaid' : content.language)]
}

/** The numbers as they are kept, so a program can count with them. */
function tableOf(data: SheetData, words: Words): string {
  const { rows, byHand } = linesOf(data)
  const line = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`
  const cell = (value: string | null): string => inLine(value ?? '').replaceAll('|', '\\|')
  return [
    line(data.columns.map(({ title, unit }) => cell(unit ? `${title} (${unit})` : title))),
    line(data.columns.map(({ kind }) => (kind === 'number' ? '---:' : '---'))),
    ...rows.map((row, at) => line(row.map((value, column) => {
      const changed = byHand.get(`${at}:${column}`)
      return changed ? `${cell(value)} (${words.was(cell(changed.was) || words.nothingBefore)})` : cell(value)
    }))),
  ].join('\n')
}

/** Between more backticks than stand anywhere in it. */
function fenced(text: string, language: string | null): string {
  let longest = 2
  for (const [run] of text.matchAll(/`+/g)) longest = Math.max(longest, run.length)
  const fence = '`'.repeat(longest + 1)
  return `${fence}${/^[\w+#.-]+$/.test(language ?? '') ? language : ''}\n${text.replace(/\r\n?/g, '\n').replace(/\n$/, '')}\n${fence}`
}
