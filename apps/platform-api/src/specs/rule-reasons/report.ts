/** SOU-5: the reasons of a project's rules as an Excel file: how many have one, the rules one in each row, and what fits no rule. */
import type { OrgTx } from '@nexgile/db'
import type { RuleReasonPair, RuleReasonState, RuleWish } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { onPaper } from '../../languages/in-place.ts'
import type { Translate } from '../doc-files/words.ts'
import { writeExcel, type Cell, type Sheet, type Workbook } from '../old-system-files/excel.ts'
import { ruleReasonRows, ruleReasons, wishesWithoutRule, type Viewer } from './read.ts'

/** Rows of one sheet: more than a project may have rules, and as many tickets as are compared. */
const MOST = 50_000
/** A day, and no text that looks like one: a filter by year finds it. */
const day = (d: string | null): Cell => (d === null ? null : { day: d })

const stateWord = (state: RuleReasonState, t: Translate): string => {
  switch (state) {
    case 'kept':
      return t('specs.ruleReasons.file.state.kept')
    case 'reason':
      return t('specs.ruleReasons.file.state.reason')
    case 'maybe':
      return t('specs.ruleReasons.file.state.maybe')
    case 'none':
      return t('specs.ruleReasons.file.state.none')
    case 'waiting':
      return t('specs.ruleReasons.file.state.waiting')
  }
}
const kindWord = (kind: RuleWish['kind'], t: Translate): string =>
  kind === 'ticket' ? t('specs.ruleReasons.file.kind.ticket') : kind === 'request' ? t('specs.ruleReasons.file.kind.request') : t('specs.ruleReasons.file.kind.change')

/** The same time in words: how long its work came before the lines of the rule. */
export function timeWord(days: RuleReasonPair['days'], t: Translate): string {
  if (days === null) return ''
  if (days === 0) return t('specs.ruleReasons.file.time.same')
  return days > 0 ? t('specs.ruleReasons.file.time.before', { count: days }) : t('specs.ruleReasons.file.time.after', { count: -days })
}

export async function reportOf(tx: OrgTx, projectId: string, viewer: Viewer, at: Date, t: Translate): Promise<{ file: Uint8Array<ArrayBuffer>; name: string }> {
  const [project] = await tx.named('specs.rule_reasons.report_project')<{ key: string; name: string }>`select key, name from spec_projects where org_id = ${tx.orgId} and id = ${projectId} and archived_at is null`
  if (!project) throw new ApiError('not_found')
  const numbers = await ruleReasons(tx, projectId, viewer)
  const { rules } = await ruleReasonRows(tx, projectId, viewer, {}, MOST)
  const { wishes } = await wishesWithoutRule(tx, projectId, viewer, {}, MOST)
  return { file: writeExcel(reasonsBook({ name: project.name, numbers, rules, wishes }, at, t)), name: `${project.key}-reasons.xlsx` }
}

export interface ReasonsRead {
  name: string
  numbers: Awaited<ReturnType<typeof ruleReasons>>
  rules: Awaited<ReturnType<typeof ruleReasonRows>>['rules']
  wishes: Awaited<ReturnType<typeof wishesWithoutRule>>['wishes']
}

/** Its sheets. Pure. */
export const reasonsBook = (read: ReasonsRead, at: Date, t: Translate): Workbook => onPaper(read, (held) => bookOf(held, at, t))

function bookOf({ name, numbers, rules, wishes }: ReasonsRead, at: Date, t: Translate): Workbook {
  const title = t('specs.ruleReasons.file.title', { name })
  const overview: Sheet = {
    name: t('specs.ruleReasons.file.sheet.overview'),
    columns: [{ title: null, width: 44 }, { title: null, width: 40 }],
    rows: [
      [title, null],
      [t('specs.ruleReasons.file.made'), at],
      [t('specs.ruleReasons.file.rules'), numbers.rules.all],
      [t('specs.ruleReasons.file.state.kept'), numbers.rules.kept],
      [t('specs.ruleReasons.file.state.reason'), numbers.rules.reason],
      [t('specs.ruleReasons.file.state.maybe'), numbers.rules.maybe],
      [t('specs.ruleReasons.file.state.none'), numbers.rules.none],
      [t('specs.ruleReasons.file.state.waiting'), numbers.rules.waiting],
      [t('specs.ruleReasons.file.tickets'), numbers.wishes.tickets],
      [t('specs.ruleReasons.file.requests'), numbers.wishes.requests],
      [t('specs.ruleReasons.file.fitNone'), numbers.wishes.fitNone],
      [t('specs.ruleReasons.file.means'), null],
    ],
  }
  const column = (key: string, width: number) => ({ title: key, width })
  const ruleSheet: Sheet = {
    name: t('specs.ruleReasons.file.sheet.rules'),
    columns: [
      column(t('specs.ruleReasons.file.column.id'), 14),
      column(t('specs.ruleReasons.file.column.feature'), 28),
      column(t('specs.ruleReasons.file.column.rule'), 60),
      column(t('specs.ruleReasons.file.column.state'), 24),
      column(t('specs.ruleReasons.file.column.reason'), 26),
      column(t('specs.ruleReasons.file.column.title'), 44),
      column(t('specs.ruleReasons.file.column.fits'), 12),
      column(t('specs.ruleReasons.file.column.since'), 14),
      column(t('specs.ruleReasons.file.column.quote'), 56),
      column(t('specs.ruleReasons.file.column.words'), 30),
      column(t('specs.ruleReasons.file.column.lines'), 34),
      column(t('specs.ruleReasons.file.column.time'), 30),
      column(t('specs.ruleReasons.file.column.decidedBy'), 22),
      column(t('specs.ruleReasons.file.column.decidedOn'), 18),
      column(t('specs.ruleReasons.file.column.dropped'), 44),
      column(t('specs.ruleReasons.file.column.address'), 50),
    ],
    rows: rules.map((r): Cell[] => {
      const { best } = r
      return [
        r.ref,
        r.feature,
        r.text,
        stateWord(r.state, t),
        best?.wish.name ?? null,
        best?.wish.title ?? null,
        best?.fit ?? null,
        day(best ? (best.wish.done ?? best.wish.on) : null),
        best?.quote ?? null,
        best?.words.join(', ') ?? null,
        best?.files.join(', ') ?? null,
        best ? timeWord(best.days, t) : null,
        best?.decidedBy?.name ?? null,
        best?.decidedAt ? new Date(best.decidedAt) : null,
        r.dropped ? `${r.dropped.name} ${r.dropped.title}` : null,
        best?.wish.url ?? null,
      ]
    }),
  }
  const wishSheet: Sheet = {
    name: t('specs.ruleReasons.file.sheet.wishes'),
    columns: [
      column(t('specs.ruleReasons.file.column.name'), 26),
      column(t('specs.ruleReasons.file.column.title'), 60),
      column(t('specs.ruleReasons.file.column.kind'), 18),
      column(t('specs.ruleReasons.file.column.askedOn'), 14),
      column(t('specs.ruleReasons.file.column.doneOn'), 14),
      column(t('specs.ruleReasons.file.column.nearest'), 60),
      column(t('specs.ruleReasons.file.column.address'), 50),
    ],
    rows: wishes.map(({ wish, nearest }): Cell[] => [wish.name, wish.title, kindWord(wish.kind, t), day(wish.on), day(wish.done), nearest ? [nearest.ref, nearest.text].filter(Boolean).join(' ') : null, wish.url]),
  }
  return { title, at, sheets: [overview, ruleSheet, wishSheet], goesOn: t('specs.ruleReasons.file.goesOn') }
}
