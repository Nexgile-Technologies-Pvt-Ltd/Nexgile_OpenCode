/**
 * OLD-7: the rules as a PDF to read, made by the maker of every PDF (`doc-files`): what it is and how sure one can be comes first, then each
 * area with its rules and their proof, then the differences from the handbook.
 *
 * Only areas are headings: with one for each rule a list of contents would be a hundred pages, and the maker would need more memory than it
 * may have. For the same reason one file holds at most `RULES` rules; more go on in further volumes, in one zip. Pure.
 */
import type { JSONContent } from '@tiptap/core'
import { N } from '@nexgile/spec-editor'
import { onPaper } from '../../languages/in-place.ts'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { fileWords, type Translate } from '../doc-files/words.ts'
import type { DataDifference, DataRule, OldSystemData } from './form.ts'
import { headLines, labelled, languageOf, minute, number, ruleName, shortCommit, titleOf, Words } from './words.ts'

/** Rules, and differences, of one volume: the maker needs about 90 KB for each. */
export const RULES = 4_000
/** Places in the code that a rule names; the data has every one. */
const PLACES = 8

export interface Volume {
  job: DocFileJob
  /** By the name of the file in the maker's folder. */
  documents: Record<string, DocFileDocument>
}

const CONTROLS = /[\u0000-\u0008\u000b-\u001f\u007f]/g
const plain = (value: string, bold = false): JSONContent[] => {
  const words = value.replace(CONTROLS, '')
  return words === '' ? [] : [{ type: N.text, text: words, ...(bold ? { marks: [{ type: N.bold }] } : {}) }]
}
/** A text with its line breaks. */
const said = (value: string): JSONContent[] => value.replaceAll('\r\n', '\n').split(/[\n\r]/).flatMap((line, i) => [...(i === 0 ? [] : [{ type: N.hardBreak }]), ...plain(line)])
const paragraph = (lines: ReadonlyArray<readonly JSONContent[]>): JSONContent => ({ type: N.paragraph, content: lines.flatMap((line, i) => (i === 0 ? line : [{ type: N.hardBreak }, ...line])) })

interface Part<T> {
  title: string
  /** What stands before its items. */
  about: JSONContent
  items: readonly T[]
}

function inVolumes<T>(parts: ReadonlyArray<Part<T>>): Array<Array<Part<T>>> {
  const volumes: Array<Array<Part<T>>> = [[]]
  let left = RULES
  for (const { title, about, items } of parts) {
    for (let from = 0; from < items.length; ) {
      if (left === 0) {
        volumes.push([])
        left = RULES
      }
      const taken = items.slice(from, from + left)
      volumes.at(-1)!.push({ title, about, items: taken })
      from += taken.length
      left -= taken.length
    }
  }
  return volumes
}

/** One, or several when there are more rules than a file holds. */
export const volumesOf = (data: OldSystemData, t: Translate): Volume[] => onPaper(data, (held) => allVolumes(held, t))

function allVolumes(data: OldSystemData, t: Translate): Volume[] {
  const w = new Words(t)
  const rules = new Map(data.rules.map((r) => [r.id, r]))
  const titles = new Map(data.areas.map((a) => [a.id, a.title]))
  const fact = (label: string, value: string | readonly JSONContent[]): JSONContent[][] => (value === '' || value.length === 0 ? [] : [[...plain(labelled(label), true), ...(typeof value === 'string' ? plain(value) : value)]])
  const places = (code: ReadonlyArray<{ repository: string; path: string; from: number; to: number; commit: string | null }>) =>
    [
      ...code.slice(0, PLACES).map((l) => `${data.repositories.length > 1 ? `${l.repository}, ` : ''}${w.place(l)}${l.commit ? ` (${shortCommit(l.commit)})` : ''}`),
      ...(code.length > PLACES ? [t('specs.oldSystemFiles.file.morePlaces', { count: code.length - PLACES })] : []),
    ].join(', ')
  const by = (who: string | null, at: string) => [...(who === null ? [] : [who]), minute(at)].join(', ')

  const careful = (r: DataRule | undefined): JSONContent[] => (r ? w.codeToday(r) : []).map((words) => ({ type: N.blockquote, content: [paragraph(fact(t('specs.codeToday.label'), said(words)))] }))

  const ruleOf = (r: DataRule): JSONContent[] => [
    paragraph([[...plain(`${ruleName(r)} `, true), ...(r.ref === null && r.text.length <= 60 ? [] : said(r.text))]]),
    // right below the rule, before what it rests on
    ...careful(r),
    paragraph([
      ...fact(t('specs.oldSystemFiles.file.column.state'), [w.stateOf(r), ...(r.confirmed ? [by(r.confirmed.by, r.confirmed.at)] : [])].join(', ')),
      ...fact(t('specs.oldSystemFiles.file.column.otherwise'), r.otherwise.map((o) => `${by(o.by, o.at)}: ${w.otherwise(o)}`).join(' ')),
      ...fact(t('specs.oldSystemFiles.file.column.reason'), r.reason ?? ''),
      ...fact(t('specs.oldSystemFiles.file.column.code'), places(r.code)),
      ...fact(t('specs.oldSystemFiles.file.column.readText'), said(r.codeRead?.text ?? '')),
      ...fact(t('specs.oldSystemFiles.file.column.readCode'), places(r.codeRead?.code ?? [])),
      ...fact(t('specs.oldSystemFiles.file.column.checked'), w.checked(r)),
      ...fact(t('specs.oldSystemFiles.file.column.handbook'), w.handbook(r)),
      ...fact(t('specs.oldSystemFiles.file.column.quote'), said(r.handbook?.quote ?? '')),
      ...fact(t('specs.oldSystemFiles.file.column.differs'), r.differences.map((n) => `${n}, ${w.difference(data.differences[n - 1]!.kind)}`).join('; ')),
      ...fact(t('specs.oldSystemFiles.file.column.sources'), w.sources(r)),
      ...fact(t('specs.oldSystemFiles.file.column.tests'), r.tests.map((c) => `${c.key} ${c.title}`).join('; ')),
    ]),
  ]
  const differenceOf = (d: DataDifference): JSONContent[] => {
    const rule = d.rule === null ? undefined : rules.get(d.rule)
    return [
      paragraph([plain(`${d.number}. ${w.difference(d.kind)}`, true)]),
      paragraph([
        ...fact(t('specs.oldSystemFiles.file.column.question'), d.title ?? ''),
        ...fact(t('specs.oldSystemFiles.file.column.id'), rule ? ruleName(rule) : ''),
        ...fact(t('specs.oldSystemFiles.file.column.area'), d.area ? (titles.get(d.area) ?? '') : ''),
        ...fact(t('specs.oldSystemFiles.file.column.today'), said(d.today.text ?? '')),
        ...fact(t('specs.oldSystemFiles.file.column.since'), said(w.since(d, rule))),
      ]),
      // the words above are those of the comparison: here too they are not told as what the code does
      ...careful(rule),
      paragraph([
        ...fact(t('specs.oldSystemFiles.file.column.code'), places(d.today.code)),
        ...fact(t('specs.oldSystemFiles.file.column.quote'), d.leftOut ? t('specs.oldSystemFiles.file.leftOut') : said(d.handbook[0]?.quote ?? '')),
        ...fact(t('specs.oldSystemFiles.file.column.handbook'), d.handbook.map((h) => w.passage(h)).join('; ')),
        ...fact(t('specs.oldSystemFiles.file.column.decision'), [w.decision(d), ...(d.decision ? [by(d.decision.by, d.decision.at)] : [])].join(', ')),
        ...fact(t('specs.oldSystemFiles.file.column.reason'), said(d.decision?.reason ?? '')),
      ]),
    ]
  }

  const ofArea = Map.groupBy(data.rules, (r) => r.area)
  const aboutArea = (a: OldSystemData['areas'][number]) =>
    paragraph([[
      ...plain(labelled(t('specs.oldSystemFiles.file.column.version')), true), ...plain(`${a.version}, `),
      ...plain(labelled(t('specs.oldSystemFiles.file.column.rules')), true), ...plain(`${number(a.rules)}, `),
      ...plain(labelled(t('specs.oldSystemFiles.file.column.confirmed')), true), ...plain(number(a.confirmed)),
    ]])
  const aboutDifferences = paragraph([plain(t('specs.oldSystemFiles.file.differencesAbout'))])
  const title = titleOf(data, t)
  const language = languageOf(data)
  const parts = [
    ...inVolumes(data.areas.map((a) => ({ title: a.title, about: aboutArea(a), items: ofArea.get(a.id) ?? [] }))).map((v) => v.map((p) => ({ title: p.title, content: [p.about, ...p.items.flatMap(ruleOf)] }))),
    ...(data.differences.length === 0 ? [] : inVolumes([{ title: t('specs.oldSystemFiles.file.sheet.differences'), about: aboutDifferences, items: data.differences }]).map((v) => v.map((p) => ({ title: p.title, content: [p.about, ...p.items.flatMap(differenceOf)] })))),
  ]
  // the differences follow the rules in one file when both have place in it
  const isShort = data.rules.length + data.differences.length <= RULES
  const volumes = isShort ? [parts.flat()] : parts
  const head: JSONContent[] = headLines(data, t).map(({ label, text }) => paragraph([[...plain(labelled(label), true), ...plain(text)]]))
  return volumes.map((chapters, v): Volume => {
    const all = [{ title: t('specs.oldSystemFiles.file.sheet.overview'), content: head }, ...chapters]
    const file = (i: number) => `document-${i + 1}.json`
    return {
      job: {
        format: 'pdf',
        head: {
          title,
          subtitles: [data.system.project, ...(volumes.length > 1 ? [t('specs.oldSystemFiles.file.volume', { number: v + 1, all: volumes.length })] : []), minute(data.madeAt)],
          version: '',
          state: '',
          project: data.system.project,
          date: data.madeAt.slice(0, 10),
          label: null,
          language,
          words: fileWords(t),
          appendices: [],
          madeAt: data.madeAt,
        },
        items: all.map((c, i) => ({ id: `part-${i + 1}`, group: null, title: c.title, kind: 'product', revision: 1, line: null, file: file(i) })),
        template: null,
      },
      documents: Object.fromEntries(all.map((c, i) => [file(i), { text: { json: { type: N.doc, content: c.content } }, changes: null, comments: [], pictures: {}, links: {}, videos: [] } satisfies DocFileDocument])),
    }
  })
}
