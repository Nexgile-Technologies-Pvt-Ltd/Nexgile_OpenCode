/** OLD-7: the tables of the Excel file: what it is, its rules one in each row, areas, differences, the sample with its grades, and every place in the code. Pure. */
import { onPaper } from '../../languages/in-place.ts'
import type { Translate } from '../doc-files/words.ts'
import type { Cell, Sheet, Workbook } from './excel.ts'
import type { OldSystemData } from './form.ts'
import { headLines, minute, number, ruleName, shortCommit, titleOf, Words } from './words.ts'

/** Places in the code that the row of a rule names; every one is in the sheet Evidence. */
const PLACES = 8
const at = (iso: string | undefined): Date | null => (iso === undefined ? null : new Date(iso))

export const workbookOf = (data: OldSystemData, t: Translate): Workbook => onPaper(data, (held) => tablesOf(held, t))

function tablesOf(data: OldSystemData, t: Translate): Workbook {
  const w = new Words(t)
  const titles = new Map(data.areas.map((a) => [a.id, a.title]))
  const rules = new Map(data.rules.map((r) => [r.id, r]))
  const area = (id: string | null) => (id === null ? '' : (titles.get(id) ?? ''))
  const place = (l: OldSystemData['rules'][number]['code'][number] | OldSystemData['differences'][number]['today']['code'][number]) => `${data.repositories.length > 1 ? `${l.repository}, ` : ''}${w.place(l)}`
  const places = (code: Array<Parameters<typeof place>[0]>) => {
    const more = code.length - PLACES
    return [...code.slice(0, PLACES).map(place), ...(more > 0 ? [t('specs.oldSystemFiles.file.more', { count: more, number: number(more) })] : [])].join('\n')
  }

  const overview: Sheet = { name: t('specs.oldSystemFiles.file.sheet.overview'), columns: [{ title: null, width: 32 }, { title: null, width: 110 }], rows: [[titleOf(data, t), null], ...headLines(data, t).map(({ label, text }): Cell[] => [label, text])] }

  // SOU-5: only where something was compared, so that a file without it has the columns that it always had
  const hasReasons = data.rules.some((r) => r.askedBy)
  const day = (on: string | null | undefined) => (on == null ? null : new Date(`${on}T00:00:00Z`))
  const reasonColumns: Sheet['columns'] = !hasReasons
    ? []
    : [
        { title: t('specs.ruleReasons.file.column.reason'), width: 44 },
        { title: t('specs.ruleReasons.file.column.fits'), width: 16 },
        { title: t('specs.ruleReasons.file.column.state'), width: 22 },
        { title: t('specs.ruleReasons.file.column.askedOn'), width: 14 },
        { title: t('specs.ruleReasons.file.column.doneOn'), width: 14 },
        { title: t('specs.ruleReasons.file.column.address'), width: 50 },
      ]
  const reasonCells = ({ askedBy: a }: OldSystemData['rules'][number]): Cell[] =>
    !hasReasons ? [] : a ? [[a.name, a.title === a.name ? '' : a.title].filter(Boolean).join(' '), a.fit, t(a.kept ? 'specs.ruleReasons.file.state.kept' : 'specs.ruleReasons.file.state.reason'), day(a.askedOn), day(a.doneOn), a.url] : [null, null, null, null, null, null]

  const ruleSheet: Sheet = {
    name: t('specs.oldSystemFiles.file.sheet.rules'),
    columns: [
      { title: t('specs.oldSystemFiles.file.column.id'), width: 16 },
      { title: t('specs.oldSystemFiles.file.column.area'), width: 26 },
      { title: t('specs.oldSystemFiles.file.column.heading'), width: 20 },
      { title: t('specs.oldSystemFiles.file.column.text'), width: 70 },
      { title: t('specs.oldSystemFiles.file.column.codeToday'), width: 60 },
      { title: t('specs.oldSystemFiles.file.column.kind'), width: 12 },
      { title: t('specs.oldSystemFiles.file.column.state'), width: 22 },
      { title: t('specs.oldSystemFiles.file.column.otherwise'), width: 40 },
      { title: t('specs.oldSystemFiles.file.column.reason'), width: 36 },
      { title: t('specs.oldSystemFiles.file.column.code'), width: 48 },
      { title: t('specs.oldSystemFiles.file.column.commit'), width: 16 },
      { title: t('specs.oldSystemFiles.file.column.readText'), width: 50 },
      { title: t('specs.oldSystemFiles.file.column.readCode'), width: 48 },
      { title: t('specs.oldSystemFiles.file.column.checked'), width: 26 },
      { title: t('specs.oldSystemFiles.file.column.handbook'), width: 40 },
      { title: t('specs.oldSystemFiles.file.column.quote'), width: 50 },
      { title: t('specs.oldSystemFiles.file.column.differs'), width: 28 },
      { title: t('specs.oldSystemFiles.file.column.sources'), width: 30 },
      ...reasonColumns,
      { title: t('specs.oldSystemFiles.file.column.confirmedBy'), width: 20 },
      { title: t('specs.oldSystemFiles.file.column.confirmedOn'), width: 18 },
      { title: t('specs.oldSystemFiles.file.column.tests'), width: 36 },
      { title: t('specs.oldSystemFiles.file.column.ruleKey'), width: 38 },
    ],
    rows: data.rules.map((r): Cell[] => [
      r.ref,
      area(r.area),
      r.heading,
      r.text,
      w.codeToday(r).join('\n') || null,
      w.kind(r.kind),
      w.stateOf(r),
      r.otherwise.map((o) => `${[...(o.by === null ? [] : [o.by]), minute(o.at)].join(', ')}: ${w.otherwise(o)}`).join('\n'),
      r.reason,
      places(r.code),
      [...new Set(r.code.flatMap((l) => (l.commit === null ? [] : [shortCommit(l.commit)])))].join('\n'),
      r.codeRead?.text ?? null,
      places(r.codeRead?.code ?? []),
      w.checked(r),
      w.handbook(r),
      r.handbook?.quote ?? null,
      // each with its number in the sheet Differences
      r.differences.map((n) => `${n}: ${w.difference(data.differences[n - 1]!.kind)}`).join('\n'),
      w.sources(r),
      ...reasonCells(r),
      r.confirmed?.by ?? null,
      at(r.confirmed?.at),
      r.tests.map((c) => `${c.key} ${c.title}`).join('\n'),
      r.id,
    ]),
  }

  const areas: Sheet = {
    name: t('specs.oldSystemFiles.file.sheet.areas'),
    columns: [
      { title: t('specs.oldSystemFiles.file.column.area'), width: 50 },
      { title: t('specs.oldSystemFiles.file.column.version'), width: 12 },
      { title: t('specs.oldSystemFiles.file.column.rules'), width: 12 },
      { title: t('specs.oldSystemFiles.file.column.confirmed'), width: 12 },
      { title: t('specs.oldSystemFiles.file.column.differences'), width: 12 },
    ],
    rows: data.areas.map((a): Cell[] => [a.title, a.version, a.rules, a.confirmed, a.differences]),
  }

  const differences: Sheet = {
    name: t('specs.oldSystemFiles.file.sheet.differences'),
    columns: [
      { title: t('specs.oldSystemFiles.file.column.number'), width: 10 },
      { title: t('specs.oldSystemFiles.file.column.differs'), width: 26 },
      { title: t('specs.oldSystemFiles.file.column.question'), width: 36 },
      { title: t('specs.oldSystemFiles.file.column.id'), width: 16 },
      { title: t('specs.oldSystemFiles.file.column.area'), width: 26 },
      { title: t('specs.oldSystemFiles.file.column.today'), width: 60 },
      { title: t('specs.oldSystemFiles.file.column.since'), width: 32 },
      { title: t('specs.oldSystemFiles.file.column.codeToday'), width: 60 },
      { title: t('specs.oldSystemFiles.file.column.code'), width: 48 },
      { title: t('specs.oldSystemFiles.file.column.quote'), width: 60 },
      { title: t('specs.oldSystemFiles.file.column.handbook'), width: 40 },
      { title: t('specs.oldSystemFiles.file.column.amount'), width: 14 },
      { title: t('specs.oldSystemFiles.file.column.decision'), width: 22 },
      { title: t('specs.oldSystemFiles.file.column.reason'), width: 40 },
      { title: t('specs.oldSystemFiles.file.column.decidedBy'), width: 20 },
      { title: t('specs.oldSystemFiles.file.column.decidedOn'), width: 18 },
      { title: t('specs.oldSystemFiles.file.column.openPoint'), width: 12 },
    ],
    rows:
      data.differences.length === 0
        ? [[t('specs.oldSystemFiles.file.noDifferences')]]
        : data.differences.map((d): Cell[] => [
            d.number,
            w.difference(d.kind),
            d.title,
            d.rule === null ? null : (rules.get(d.rule)?.ref ?? null),
            area(d.area),
            d.today.text,
            w.since(d, d.rule === null ? undefined : rules.get(d.rule)) || null,
            (d.rule === null ? [] : w.codeToday(rules.get(d.rule)!)).join('\n') || null,
            places(d.today.code),
            d.leftOut ? t('specs.oldSystemFiles.file.leftOut') : (d.handbook[0]?.quote ?? null),
            d.handbook.map((h) => w.passage(h)).join('\n'),
            d.amount,
            w.decision(d),
            d.decision?.reason ?? null,
            d.decision?.by ?? null,
            at(d.decision?.at),
            d.openPoint,
          ]),
  }

  const graded = data.sample?.grades ?? []
  const sample: Sheet = {
    name: t('specs.oldSystemFiles.file.sheet.sample'),
    columns: [
      { title: t('specs.oldSystemFiles.file.column.number'), width: 10 },
      { title: t('specs.oldSystemFiles.file.column.id'), width: 16 },
      { title: t('specs.oldSystemFiles.file.column.area'), width: 26 },
      { title: t('specs.oldSystemFiles.file.column.text'), width: 70 },
      { title: t('specs.oldSystemFiles.file.column.answer'), width: 22 },
      { title: t('specs.oldSystemFiles.file.column.right'), width: 60 },
      { title: t('specs.oldSystemFiles.file.column.gradedBy'), width: 20 },
      { title: t('specs.oldSystemFiles.file.column.gradedOn'), width: 18 },
      { title: t('specs.oldSystemFiles.file.column.counts'), width: 10 },
      { title: t('specs.oldSystemFiles.file.column.now'), width: 20 },
    ],
    rows:
      graded.length === 0
        ? [[data.sample && data.sample.endedAt === null ? t('specs.oldSystemFiles.file.sampleOpen') : t('specs.oldSystemFiles.file.noSample')]]
        : graded.flatMap((g) => g.answers.map((a): Cell[] => [g.place, g.ref, g.area, g.text, w.answer(a.answer), a.right, a.by, at(a.at), w.yes(a.counts), w.now(g.now)])),
  }

  const evidence: Sheet = {
    name: t('specs.oldSystemFiles.file.sheet.evidence'),
    columns: [
      { title: t('specs.oldSystemFiles.file.column.id'), width: 16 },
      { title: t('specs.oldSystemFiles.file.column.repository'), width: 30 },
      { title: t('specs.oldSystemFiles.file.column.file'), width: 60 },
      { title: t('specs.oldSystemFiles.file.column.from'), width: 10 },
      { title: t('specs.oldSystemFiles.file.column.to'), width: 10 },
      { title: t('specs.oldSystemFiles.file.column.commit'), width: 44 },
      { title: t('specs.oldSystemFiles.file.column.isTest'), width: 8 },
      { title: t('specs.oldSystemFiles.file.column.address'), width: 80 },
      { title: t('specs.oldSystemFiles.file.column.readText'), width: 60 },
      { title: t('specs.oldSystemFiles.file.column.ruleKey'), width: 38 },
    ],
    rows: data.rules.flatMap((r) => [...r.code.map((l) => ({ l, then: null })), ...(r.codeRead?.code ?? []).map((l) => ({ l, then: r.codeRead!.text }))].map(({ l, then }): Cell[] => [ruleName(r), l.repository, l.path, l.from, l.to, l.commit, w.yes(l.test), l.url, then, r.id])),
  }
  return { title: titleOf(data, t), at: new Date(data.madeAt), sheets: [overview, ruleSheet, areas, differences, sample, evidence], goesOn: t('specs.oldSystemFiles.file.goesOn') }
}
