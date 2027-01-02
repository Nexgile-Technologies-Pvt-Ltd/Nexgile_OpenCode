/**
 * A parity plan as a Word file or a PDF (RPL-1): what stands in it, as a shared document's own nodes, so that nothing
 * a feature, a rule or a reason says can be read as Markdown. The file itself is made as any other (`specs/doc-files`).
 *
 * The numbers come first, then what is still open (features, and decided features with rules nobody decided), then each
 * feature of the old system with what stands for it, its decision and its rules, and last what is on the new system only. The words of the old system's rules are left
 * out as in the list and in the CSV: the items come from `itemsJson`, which leaves them out.
 */
import type { JSONContent } from '@tiptap/core'
import { N } from '@nexgile/spec-editor'
import type { ParityCounts, ParityEntity, ParityItem, ParityPlan } from '@nexgile/platform-client'
import { onPaper } from '../../languages/in-place.ts'
import { PARITY_STATE_KEYS } from './csv.ts'

export interface ParityDocumentWords {
  t: (key: string, values?: Record<string, unknown>) => string
  /** A day in the reader's time zone. */
  day: (iso: string) => string
}

const text = (value: string, bold = false): JSONContent => ({ type: N.text, text: value, ...(bold ? { marks: [{ type: N.bold }] } : {}) })
const inline = (nodes: readonly JSONContent[]): JSONContent[] => nodes.filter((n) => n.type !== N.text || n.text !== '')
const heading = (level: number, words: string): JSONContent => ({ type: N.heading, attrs: { level }, content: inline([text(words)]) })
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: N.paragraph, content: inline(content) })

/** What a cell or a paragraph says, one line below the other. */
type Line = readonly JSONContent[]
const lines = (all: readonly Line[]): JSONContent[] => all.filter((l) => l.length > 0).flatMap((l, n) => (n === 0 ? inline(l) : [{ type: N.hardBreak }, ...inline(l)]))
const table = (head: readonly string[], rows: ReadonlyArray<readonly (readonly Line[])[]>): JSONContent => ({
  type: N.specTable,
  content: [
    { type: N.specTableRow, content: head.map((h) => ({ type: N.specTableHeader, content: inline([text(h)]) })) },
    ...rows.map((cells) => ({ type: N.specTableRow, content: cells.map((cell) => ({ type: N.specTableCell, content: lines(cell) })) })),
  ],
})

/** A rule as a cell says it: its ID, then its words. */
const ruleLine = (e: Pick<ParityEntity, 'ref' | 'text'>, hidden: string): Line => [...(e.ref ? [text(`${e.ref} `, true)] : []), text(e.text ?? hidden)]

/** What was decided and by whom, whether that still holds, and the proof: one line for each. */
function decisionLines(i: ParityItem, { t, day }: ParityDocumentWords): Line[] {
  const person = (p: { name: string | null } | null) => p?.name ?? t('specs.workItems.formerMember')
  const out: Line[] = [[text(t(PARITY_STATE_KEYS[i.state]), true), ...(i.withFeature ? [text(`, ${t('specs.parity.withFeature')}`)] : [])]]
  const d = i.decision
  if (d && i.lookAgain) out.push([text(t('specs.parity.file.decidedBefore', { state: t(PARITY_STATE_KEYS[d.state]) }))])
  else if (d && i.waiting) out.push([text(t('specs.parity.file.dropWaits'))])
  if (d?.reason) out.push([text(d.reason)])
  if (d) out.push([text(t('specs.parity.file.byOn', { name: person(d.by), day: day(d.at) }))])
  if (d?.agreedAt) out.push([text(t('specs.parity.file.agreedOn', { name: person(d.agreedBy), day: day(d.agreedAt) }))])
  if (i.proved) out.push([text(i.proof.testCase ? t('specs.parity.file.provedBy', { key: i.proof.testCase.key }) : t('specs.parity.file.provedByRules'))])
  if (i.late) out.push([text(t('specs.parity.file.late', { day: day(i.since) }))])
  if (i.old?.gone) out.push([text(t('specs.parity.file.oldGone', { day: day(i.old.gone.at) }))])
  return out
}

const NUMBERS = [
  ['total', 'specs.parity.file.numbers.total'],
  ['kept', 'specs.parity.state.kept'],
  ['changed', 'specs.parity.state.changed'],
  ['dropped', 'specs.parity.state.dropped'],
  ['open', 'specs.parity.state.open'],
  ['waiting', 'specs.parity.file.numbers.waiting'],
  ['lookAgain', 'specs.parity.file.numbers.lookAgain'],
  ['proved', 'specs.parity.file.numbers.proved'],
  ['late', 'specs.parity.file.numbers.late'],
  ['gone', 'specs.parity.file.numbers.gone'],
  ['added', 'specs.parity.file.numbers.added'],
] as const satisfies ReadonlyArray<readonly [keyof ParityCounts, string]>
/** Said also when there are none: they add up to the total. */
const ALWAYS: ReadonlySet<keyof ParityCounts> = new Set(['total', 'kept', 'changed', 'dropped', 'open', 'proved'])

/** `items` as `allItems` orders them: each feature followed by its rules. */
export const parityDocument = (plan: ParityPlan, items: readonly ParityItem[], words: ParityDocumentWords, number: (n: number) => string): JSONContent =>
  onPaper({ plan, items }, (held) => documentOf(held.plan, held.items, words, number))

function documentOf(plan: ParityPlan, items: readonly ParityItem[], words: ParityDocumentWords, number: (n: number) => string): JSONContent {
  const { t } = words
  const hidden = t('specs.parity.file.hidden')
  const rulesOf = new Map<string, ParityItem[]>()
  for (const i of items) {
    if (i.level !== 'rule' || !i.parentId) continue
    const list = rulesOf.get(i.parentId)
    if (list) list.push(i)
    else rulesOf.set(i.parentId, [i])
  }
  const features = items.filter((i) => i.level === 'feature')
  const old = features.filter((i) => i.old !== null)
  const added = features.filter((i) => i.old === null)
  const open = old.flatMap((i): string[] => {
    const name = i.old!.name
    if (i.state === 'open') return [i.waiting ? t('specs.parity.file.open.waiting', { name }) : name]
    // a feature can be decided while rules of it are not
    const count = (rulesOf.get(i.id) ?? []).filter((r) => r.old !== null && r.state === 'open').length
    return count > 0 ? [t('specs.parity.file.open.rules', { name, count, formatted: number(count) })] : []
  })
  const side = (s: ParityPlan['old'] | ParityPlan['new']) => (s.folder ? t('specs.parity.head.sideFolder', { project: s.projectName, folder: s.folder.title }) : s.projectName)
  const partners = (i: ParityItem) => [...new Set(i.new.filter((n) => n.gone === null).map((n) => n.name))]
  /** A rule of the new system in a rule's row, below the name of its feature where that is another one than its row's feature. */
  const facing = (i: ParityItem, among: readonly string[]): Line[] =>
    i.new.flatMap((n): Line[] => [...(among.length === 1 && among[0] === n.name ? [] : [[text(t('specs.parity.file.of', { name: n.name }))]]), ruleLine(n, hidden), ...(n.gone ? [[text(t('specs.parity.file.newGone', { day: words.day(n.gone.at) }))]] : [])])

  const content: JSONContent[] = [
    // a document that begins with a heading gets no title of its own: the file has the plan's name already
    heading(1, t('specs.parity.file.sides')),
    paragraph(...lines([[text(t('specs.parity.head.old', { name: side(plan.old) }))], [text(t('specs.parity.head.new', { name: side(plan.new) }))]])),
    ...(plan.old.mayRead ? [] : [paragraph(text(t('specs.parity.file.oldHidden', { name: plan.old.projectName })))]),
    ...(plan.full ? [paragraph(text(t('specs.parity.note.full')))] : []),
    heading(1, t('specs.parity.file.numbers.title')),
    table(
      ['', t('specs.parity.file.features'), t('specs.parity.file.rules')],
      NUMBERS.filter(([n]) => ALWAYS.has(n) || plan.features[n] > 0 || plan.rules[n] > 0).map(([n, key]) => [[[text(t(key), n === 'total')]], [[text(number(plan.features[n]))]], [[text(number(plan.rules[n]))]]]),
    ),
    heading(1, t('specs.parity.file.open.title')),
    open.length === 0
      ? paragraph(text(t('specs.parity.file.open.none')))
      : {
          type: N.bulletList,
          content: open.map((what) => ({ type: N.listItem, content: [paragraph(text(what))] })),
        },
    heading(1, t('specs.parity.file.features')),
  ]
  if (old.length === 0) content.push(paragraph(text(t('specs.parity.file.noFeatures'))))
  for (const i of old) {
    const names = partners(i)
    content.push(heading(2, i.old!.name))
    content.push(paragraph(...lines([[text(names.length > 0 ? t('specs.parity.head.new', { name: names.join(', ') }) : t('specs.parity.file.noPair'))], ...decisionLines(i, words)])))
    // the rules of its partners that stand for none of the old ones have no old side here either
    const rules = rulesOf.get(i.id) ?? []
    if (rules.length > 0) {
      content.push(
        table(
          [t('specs.parity.export.columns.rule'), t('specs.parity.export.columns.newRule'), t('specs.parity.file.decision')],
          rules.map((r) => [r.old ? [ruleLine(r.old, hidden)] : [[text(t('specs.parity.file.newOnly'))]], facing(r, names), decisionLines(r, words)]),
        ),
      )
    }
  }
  if (added.length > 0) {
    content.push(heading(1, t('specs.parity.file.addedTitle')), paragraph(text(t('specs.parity.file.addedIntro'))))
    content.push(
      table(
        [t('specs.parity.export.columns.newFeature'), t('specs.parity.file.rules')],
        added.map((i) => [i.new.map((n): Line => [text(n.name)]), (rulesOf.get(i.id) ?? []).flatMap((r) => r.new.map((n) => ruleLine(n, hidden)))]),
      ),
    )
  }
  return { type: N.doc, content }
}

/** A volume of the PDF of a large plan: its blocks, and what it begins and ends with, by their headings. */
export interface ParityVolume {
  json: JSONContent
  first: string
  last: string
}

const headingOf = (block: JSONContent | undefined): string => (block?.type === N.heading ? (block.content ?? []).map((c) => c.text ?? '').join('') : '')
const sizeOf = (block: JSONContent) => JSON.stringify(block).length

/**
 * BIG-1: a plan of 1,000 features with 12,000 rules is more than the maker of a PDF can hold, so it is divided into documents of at most
 * `most` characters of JSON. A feature stays with its rules; one that is larger alone is divided between its rows. Each volume after the
 * first begins with the heading that it goes on with.
 */
export function parityVolumes(document: JSONContent, most: number): ParityVolume[] {
  // what stays together: the headings with what follows them, and each further part of a long table
  const pieces: JSONContent[][] = [[]]
  for (const block of document.content ?? []) {
    if (block.type === N.heading && pieces.at(-1)!.some((b) => b.type !== N.heading)) pieces.push([])
    for (const [i, part] of inTables(block, most).entries()) {
      if (i > 0) pieces.push([])
      pieces.at(-1)!.push(part)
    }
  }
  const volumes: ParityVolume[] = []
  let size = 0
  let top: JSONContent | null = null
  for (const piece of pieces) {
    const own = piece.reduce((n, block) => n + sizeOf(block), 0)
    const names = piece.map(headingOf).filter((name) => name !== '')
    const tops = piece.filter((block) => block.type === N.heading && block.attrs?.level === 1)
    if (volumes.length === 0 || (size > 0 && size + own > most)) {
      const goesOn = top !== null && tops.length === 0 ? [top] : []
      const first = names[0] ?? volumes.at(-1)?.last ?? ''
      volumes.push({ json: { type: N.doc, content: goesOn }, first, last: first })
      size = 0
    }
    const volume = volumes.at(-1)!
    volume.json.content!.push(...piece)
    volume.last = names.at(-1) ?? volume.last
    size += own
    top = tops.at(-1) ?? top
  }
  return volumes
}

/** A table of more than `most` characters as several, each with the row of its headings; any other block as it is. */
function inTables(block: JSONContent, most: number): JSONContent[] {
  if (block.type !== N.specTable || sizeOf(block) <= most) return [block]
  const [head, ...rows] = block.content!
  const tables: JSONContent[][] = [[]]
  let size = 0
  for (const row of rows) {
    const own = sizeOf(row)
    if (size > 0 && size + own > most) {
      tables.push([])
      size = 0
    }
    tables.at(-1)!.push(row)
    size += own
  }
  return tables.map((own) => ({ ...block, content: [head!, ...own] }))
}
