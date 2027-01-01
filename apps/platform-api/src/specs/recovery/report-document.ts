/**
 * WHL-5: the report of a long run as a Word file or a PDF: what stands in it, as a shared document's own nodes, so that nothing a document, a
 * question or a person says can be read as Markdown (as a parity plan's list, `parity/document.ts`). The file itself is made as any other
 * (`specs/doc-files`). It has the lines in the order of the page, each with its sources, and what was decided with who and why.
 */
import type { RecoveryReport, RecoveryReportLine } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import { decidedWords, groupWords, kindWords, leftOutFiles, leftOutWords, missingWords, modelLines, reportHead, sideWords, type ReportSay } from '@nexgile/spec-model/run-report-words'
import type { JSONContent } from '@tiptap/core'
import { onPaper } from '../../languages/in-place.ts'

export interface ReportWords extends ReportSay {
  /** A day in the reader's time zone. */
  day: (iso: string) => string
}

const F = 'specs.recovery.report.file'
type Line = readonly JSONContent[]

const text = (value: string, bold = false): JSONContent => ({ type: N.text, text: value, ...(bold ? { marks: [{ type: N.bold }] } : {}) })
const inline = (nodes: readonly JSONContent[]): JSONContent[] => nodes.filter((n) => n.type !== N.text || n.text !== '')
const lines = (all: readonly Line[]): JSONContent[] => all.filter((l) => l.length > 0).flatMap((l, n) => (n === 0 ? inline(l) : [{ type: N.hardBreak }, ...inline(l)]))
const heading = (level: number, words: string): JSONContent => ({ type: N.heading, attrs: { level }, content: inline([text(words)]) })
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: N.paragraph, content: inline(content) })
const bullets = (items: readonly string[]): JSONContent => ({ type: N.bulletList, content: items.map((what) => ({ type: N.listItem, content: [paragraph(text(what))] })) })
const table = (head: readonly string[], rows: ReadonlyArray<readonly (readonly Line[])[]>): JSONContent => ({
  type: N.specTable,
  content: [
    { type: N.specTableRow, content: head.map((h) => ({ type: N.specTableHeader, content: inline([text(h)]) })) },
    ...rows.map((cells) => ({ type: N.specTableRow, content: cells.map((cell) => ({ type: N.specTableCell, content: lines(cell) })) })),
  ],
})

const sideLine = (side: RecoveryReportLine['sides'][number], words: ReportWords): Line => [text(`${sideWords(side, words)}: `, true), text(side.says ?? words.t('specs.recovery.report.saysNothing'))]

function stateWords(line: RecoveryReportLine, words: ReportWords): Line[] {
  const { t, day } = words
  const somebody = (p: { name: string | null } | null) => p?.name ?? t('specs.workItems.formerMember')
  if (line.asked) return [[text(t(`${F}.asked`, { name: somebody(line.asked.person), day: day(line.asked.at) }))]]
  const d = line.decision
  if (!d) return [[text(t(`${F}.open`))]]
  return [
    [text(d.text ?? decidedWords(d, words), true)],
    ...(d.why ? [[text(d.why)]] : []),
    ...(d.by && d.at ? [[text(t(`${F}.byOn`, { name: somebody(d.by), day: day(d.at) }))]] : []),
  ]
}

/** `others`: lines that ask the same as one of these, and stand with it. */
function linesOf(all: readonly RecoveryReportLine[], others: readonly RecoveryReportLine[], words: ReportWords): JSONContent {
  const { t } = words
  return table(
    [t(`${F}.columns.what`), t(`${F}.columns.says`), t(`${F}.columns.state`)],
    all.map((l) => [
      [[text(kindWords(l.kind, words), true)], [text(l.title)], ...(l.page ? [[text(t('specs.recovery.report.onPage', { page: l.page.title }))]] : []), ...(l.reason ? [[text(l.reason)]] : []), ...others.filter((o) => o.sameAs === l.id).map((o) => [text(`${t('specs.recovery.report.same.also')} `, true), text(o.page && o.page.title !== l.page?.title ? `${t('specs.recovery.report.onPage', { page: o.page.title })}: ${o.title}` : o.title)])],
      [...l.sides.map((s) => sideLine(s, words)), ...(l.now ? [[text(`${t('specs.recovery.report.forNow')} `, true), text(l.now)]] : [])],
      stateWords(l, words),
    ]),
  )
}

export const reportDocument = (report: RecoveryReport, words: ReportWords): JSONContent => onPaper(report, (held) => documentOf(held, words))

function documentOf(report: RecoveryReport, words: ReportWords): JSONContent {
  const { t, number, money } = words
  const { counts, written: w, checked, lines: all } = report
  const content: JSONContent[] = [
    // a document that begins with a heading gets no title of its own: the file has the report's name already
    heading(1, t(`${F}.summary`)),
    ...reportHead(report, words).map((s) => paragraph(text(s))),
  ]
  const missing = report.missing.map((m) => missingWords(m, words))
  // of a run that ended early, what is missing comes first
  const missingPart = missing.length > 0 ? [heading(1, t('specs.recovery.report.missing.title')), bullets(missing)] : []
  if (report.early) content.push(...missingPart)
  for (const group of ['differs', 'nobody'] as const) {
    const own = all.filter((l) => l.group === group && l.sameAs === null)
    const n = counts[group].open + counts[group].asked + counts[group].decided
    const none = groupWords(group, { newProduct: report.newProduct, all: 0, count: 0 }, words)
    content.push(heading(1, groupWords(group, { newProduct: report.newProduct, all: 1, count: n }, words)))
    content.push(own.length === 0 ? paragraph(text(none)) : linesOf(own, all.filter((l) => l.sameAs !== null), words))
  }
  if (report.more > 0) content.push(paragraph(text(t('specs.recovery.report.more', { count: report.more, formatted: number(report.more) }))))
  if (report.closed > 0) content.push(paragraph(text(t('specs.recovery.report.closed', { count: report.closed, formatted: number(report.closed) }))))
  content.push(
    heading(1, t('specs.recovery.report.numbers.title')),
    table(
      ['', t(`${F}.columns.number`)],
      [
        ['features', number(w.features)],
        ['requirements', number(w.requirements)],
        ['criteria', number(w.criteria)],
        ['edges', number(w.edges)],
        ['designs', number(w.designs)],
        ...(w.products === 0 ? [] : [['products', number(w.products)]]),
        ...(w.parts === null ? [] : [['parts', number(w.parts)]]),
        ...(checked ? [['checked', t('specs.recovery.report.numbers.agree', { agree: number(checked.agree + checked.decided), all: number(checked.all) })]] : []),
        ...(report.costUsd === null ? [] : [['cost', money(report.costUsd)]]),
      ].map(([key, value]) => [[[text(t(`specs.recovery.report.numbers.${key}`))]], [[text(value!)]]]),
    ),
  )
  if (report.models) content.push(heading(1, t('specs.recovery.models.didTitle')), bullets(modelLines(report.models, words, report.newProduct)))
  if (!report.early) content.push(...missingPart)
  const leftOutLine = (l: RecoveryReport['leftOut'][number]): string => {
    const names = l.names.length > 0 ? ` (${l.names.join(', ')})` : ''
    if (report.newProduct) return leftOutWords(l, words) + names
    return l.files > 0 ? `${leftOutWords(l, words)}. ${leftOutFiles(l.files, words)}${names}` : `${leftOutWords(l, words)}${names}.`
  }
  if (report.leftOut.length > 0) content.push(heading(1, t('specs.recovery.report.leftOut.title')), bullets(report.leftOut.map(leftOutLine)))
  if (report.odd) {
    const { products, orders } = report.odd
    const about = products.map((p) => t(p.isUsed ? 'specs.recovery.odd.line.used' : 'specs.recovery.odd.line.product', { file: p.file, name: p.name, why: p.why }).replace(/ {2,}/g, ' '))
    content.push(heading(1, t('specs.recovery.odd.title')))
    if (about.length > 0) content.push(bullets(about))
    if (orders.length > 0) content.push(paragraph(text(t('specs.recovery.odd.orders', { count: orders.length, formatted: number(orders.length) }))), bullets(orders.map((o) => t('specs.recovery.odd.line.order', { place: o.name, words: o.words.replace(/\s+/g, ' ') }))))
  }
  return { type: N.doc, content }
}
