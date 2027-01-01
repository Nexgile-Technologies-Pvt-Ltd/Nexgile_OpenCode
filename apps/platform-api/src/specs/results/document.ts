/**
 * Results (SHL-5) as one page for somebody who does not open the application: which project and which months, the six numbers with what they
 * were counted from and how, and when it was made. For an organisation the projects stand below, as many as the page has room for. Pure.
 *
 * Its words are those of the page (`@nexgile/shared/specs/project-results`). It names no person, not even who made it.
 */
import type { JSONContent } from '@tiptap/core'
import { RESULT_NUMBERS, type OrgResultsProject, type ProjectResults, type RESULT_PAPERS } from '@nexgile/platform-client'
import { resultPeriodWords, resultValue, sayResult, type ResultWords, type SaidNumber } from '@nexgile/shared/specs/project-results'
import { N } from '@nexgile/spec-editor'
import { onPaper } from '../../languages/in-place.ts'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { fileWords, languageTag } from '../doc-files/words.ts'

/** The most projects on the page of an organisation; with long names there are fewer (`routes.ts`). */
export const PROJECTS_ON_PAGE = 12

/** A name may be 200 characters long; the page has to stay one. */
const TITLE_CHARS = 60
const ROW_CHARS = 40
const short = (name: string, chars: number) => (Array.from(name).length > chars ? `${Array.from(name).slice(0, chars - 1).join('').trimEnd()}…` : name)

const text = (value: string, isBold = false): JSONContent => ({ type: N.text, text: value, ...(isBold ? { marks: [{ type: N.bold }] } : {}) })
const paragraph = (value: string): JSONContent => ({ type: N.paragraph, content: [text(value)] })
type Line = readonly [value: string, isBold?: boolean]
const cell = (type: string, lines: readonly Line[]): JSONContent => ({
  type,
  content: lines.filter(([value]) => value !== '').flatMap(([value, isBold], n) => [...(n > 0 ? [{ type: N.hardBreak }] : []), text(value, isBold)]),
})
const table = (head: readonly string[], rows: ReadonlyArray<ReadonlyArray<readonly Line[]>>): JSONContent => ({
  type: N.specTable,
  content: [
    { type: N.specTableRow, content: head.map((h) => cell(N.specTableHeader, [[h]])) },
    ...rows.map((cells) => ({ type: N.specTableRow, content: cells.map((lines) => cell(N.specTableCell, lines)) })),
  ],
})

export interface ResultsOf {
  /** The project's name, or null for all projects of the organisation. */
  project: string | null
  /** Null in a personal space. */
  org: string | null
  results: Pick<ProjectResults, 'period' | 'madeAt' | 'numbers'>
  /** Of an organisation, in the order of the page. */
  projects?: readonly OrgResultsProject[]
  moreProjects?: number
}
export interface ResultsFile {
  job: DocFileJob
  document: DocFileDocument
  /** Every word of it, for whoever looks for what must not leave. */
  words: string
}

const wordsOf = (node: JSONContent): string[] => [...(node.text === undefined ? [] : [node.text]), ...(node.content ?? []).flatMap(wordsOf)]

export const resultsFile = (of: ResultsOf, paper: (typeof RESULT_PAPERS)[number], words: ResultWords, projectsOnPage = PROJECTS_ON_PAGE): ResultsFile => onPaper(of, (held) => fileOf(held, paper, words, projectsOnPage))

function fileOf(of: ResultsOf, paper: (typeof RESULT_PAPERS)[number], words: ResultWords, projectsOnPage: number): ResultsFile {
  const { t, locale } = words
  const { period, madeAt, numbers } = of.results
  const when = resultPeriodWords(period.kind, period.from, words)
  const before = resultPeriodWords(period.kind, period.beforeFrom, words)
  const made = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }).format(new Date(madeAt))
  // a personal space has a name that nobody sees, and it can be the person's
  const org = of.org === null ? null : short(of.org, TITLE_CHARS)
  const name = of.project === null ? (org ?? t('specs.results.yourProjects')) : short(of.project, TITLE_CHARS)
  const title = t('specs.results.file.title', { name })
  const subtitles = [
    of.project === null || org === null ? t('specs.results.file.compared', { period: when, before }) : t('specs.results.file.comparedIn', { org, period: when, before }),
    t(period.running ? 'specs.results.file.madeRunning' : 'specs.results.file.made', { at: made }),
  ]
  const toSay = (p: OrgResultsProject) => RESULT_NUMBERS.filter((name) => p.numbers[name].state === 'counted').length
  // the room is for those that have the most to say
  const shown = (of.projects ?? []).toSorted((a, b) => toSay(b) - toSay(a)).slice(0, projectsOnPage)
  const more = (of.projects ?? []).length - shown.length + (of.moreProjects ?? 0)
  const said = RESULT_NUMBERS.map((name) => sayResult(name, numbers[name], words))
  const hasDash = shown.some((p) => RESULT_NUMBERS.some((name) => p.numbers[name].state !== 'counted'))
  const notes = [...(more > 0 ? [t('specs.results.file.moreProjects', { count: more })] : []), ...(hasDash ? [t('specs.results.table.dash')] : [])]
  const head = [t('specs.results.file.what'), t('specs.results.file.value')]
  const value = (n: SaidNumber): Line[] => [[n.value, n.hasValue], [n.change ?? '']]
  const content: JSONContent[] = [
    ...(of.projects === undefined
      ? [table([...head, t('specs.results.file.howCounted')], said.map((n) => [[[n.name, true]], value(n), [[n.from], [n.how]]]))]
      : [
          // how they are counted stands below the projects, over the whole width: that leaves room for more of them
          table([...head, t('specs.results.file.counted')], said.map((n) => [[[n.name, true]], value(n), [[n.from]]])),
          ...(shown.length === 0
            ? []
            : [
                table(
                  [t('specs.results.table.project'), t('specs.results.table.agreed'), t('specs.results.table.merged'), t('specs.results.table.sentBack'), t('specs.results.table.tested'), t('specs.results.table.differences'), t('specs.results.table.cost')],
                  shown.map((p) => [[[short(p.name, ROW_CHARS), true]], ...RESULT_NUMBERS.map((name): Line[] => [[p.numbers[name].state === 'counted' ? resultValue(name, p.numbers[name], words) : '–']])]),
                ),
              ]),
          // one line for both: each line more is one project less on the page
          ...(notes.length > 0 ? [paragraph(notes.join(' '))] : []),
          table([t('specs.results.file.what'), t('specs.results.file.how')], said.map((n) => [[[n.name, true]], [[n.how]]])),
        ]),
    paragraph(t('specs.results.file.noPeople')),
  ]
  const json: JSONContent = { type: N.doc, content }
  return {
    words: [title, ...subtitles, ...wordsOf(json)].join('\n'),
    document: { text: { json }, changes: null, comments: [], pictures: {}, links: {}, videos: [] },
    job: {
      format: 'pdf',
      head: {
        title,
        subtitles,
        version: when,
        state: '',
        project: name,
        date: made,
        label: null,
        language: languageTag(title),
        words: fileWords(t),
        appendices: [],
        paper,
        hasContents: false,
      },
      items: [{ id: 'results', group: null, title: of.project === null ? t('specs.results.file.allProjects') : when, kind: 'product', revision: 1, line: null, file: 'document-1.json' }],
      template: null,
    },
  }
}
