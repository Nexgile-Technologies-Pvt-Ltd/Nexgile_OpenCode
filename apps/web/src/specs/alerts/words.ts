/** The words of the alerts beside a page (PGE-6), without React: the server says the facts, and each reader has them in their own language. */
import { PAGE_ALERT_LIMITS, type HiddenPageAlert, type PageAlert, type PageAlertKind, type PageAlertReason } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { activeLanguage, formatDate, formatNumber, formatRelative, listFormat } from '../../format'
import type { AlertKind } from '../components/AlertCard'

export type Translate = (key: string, values?: Record<string, unknown>) => string

/** The order of the server among the other cards of a page, all of which ask the person something. */
export const WEIGHTS: Readonly<Record<PageAlertKind, number>> = { difference: 64, contradiction: 63, flags: 62, value_elsewhere: 61.5, untested: 61, source_changed: 59, summary_behind: 58.5, design_behind: 58, work_behind: 57.5, ready: 45 }
/** The one that a link leads to comes before all that do not stop the person. */
export const ASKED_WEIGHT = 79

export const LOOKS: Readonly<Record<PageAlertKind, AlertKind>> = {
  difference: 'warning',
  contradiction: 'warning',
  flags: 'question',
  value_elsewhere: 'warning',
  untested: 'warning',
  source_changed: 'info',
  summary_behind: 'warning',
  design_behind: 'warning',
  work_behind: 'warning',
  ready: 'question',
}

export const REASON_KEYS: Readonly<Record<PageAlertReason, string>> = {
  later: 'specs.alerts.reason.later',
  not_a_problem: 'specs.alerts.reason.notAProblem',
  not_my_part: 'specs.alerts.reason.notMyPart',
}

/** Each kind in one line of the history, however many things it was about then. */
export const KIND_KEYS: Readonly<Record<PageAlertKind, string>> = {
  difference: 'specs.alerts.kind.difference',
  contradiction: 'specs.alerts.kind.contradiction',
  flags: 'specs.alerts.kind.flags',
  value_elsewhere: 'specs.alerts.kind.valueElsewhere',
  untested: 'specs.alerts.kind.untested',
  source_changed: 'specs.alerts.kind.sourceChanged',
  summary_behind: 'specs.alerts.kind.summaryBehind',
  design_behind: 'specs.alerts.kind.designBehind',
  work_behind: 'specs.alerts.kind.workBehind',
  ready: 'specs.alerts.kind.ready',
}

const DIFFERENCE_KEYS = { requirement: 'specs.alerts.difference.requirement', design: 'specs.alerts.difference.design', page: 'specs.alerts.difference.page' } as const
const pageWord = (kind: SpecDocumentKind): keyof typeof DIFFERENCE_KEYS => (kind === 'requirements' ? 'requirement' : kind === 'design' || kind === 'system_design' ? 'design' : 'page')

const FLAG_KEYS = {
  contradicts: 'specs.pieces.kindCount.contradicts',
  differs: 'specs.pieces.kindCount.differs',
  missing: 'specs.pieces.kindCount.missing',
  unclear: 'specs.pieces.kindCount.unclear',
  twice: 'specs.pieces.kindCount.twice',
} as const

export interface AlertWords {
  title: string
  text: string
}

/** `mayApprove`: the button of a page that is ready approves it, and asks nobody else to. */
export function alertWords(alert: PageAlert, on: SpecDocumentKind, t: Translate, { mayApprove = false, openCases = 0 }: { mayApprove?: boolean; /** Cases of the page without an answer, which its bar counts. */ openCases?: number } = {}): AlertWords {
  const { count } = alert
  const list = (parts: string[]) => listFormat(activeLanguage()).format(parts)
  switch (alert.kind) {
    case 'difference':
      return { title: t(DIFFERENCE_KEYS[pageWord(on)], { count }), text: alert.question ?? t('specs.alerts.whichIsRight') }
    case 'contradiction':
      return { title: t('specs.alerts.contradiction.title', { count }), text: alert.question ?? t('specs.alerts.whichIsRight') }
    case 'flags':
      return { title: t('specs.alerts.flags.title', { count }), text: t('specs.alerts.flags.text', { kinds: list(alert.kinds.map((k) => t(FLAG_KEYS[k.kind], { count: k.count }))) }) }
    case 'value_elsewhere': {
      const { rule, was, now, others, places } = alert
      const names = places.map((p) => (p.on === 'design' ? t('specs.alerts.valueElsewhere.design', { title: p.name }) : p.name))
      const said = now === null ? t('specs.alerts.valueElsewhere.gone', { rule, was }) : t('specs.alerts.valueElsewhere.changed', { rule, now })
      // with several rules `count` holds the places of them all: how many are left out is known for one rule only
      const more = others > 0 ? 0 : count - places.length
      const where = more > 0 ? t('specs.alerts.valueElsewhere.more', { places: names.join(', '), count: more }) : t('specs.alerts.valueElsewhere.places', { places: list(names) })
      return {
        title: others > 0 ? t('specs.alerts.valueElsewhere.titleSeveral', { count }) : t('specs.alerts.valueElsewhere.title', { count, was }),
        text: [said, where, ...(others > 0 ? [t('specs.alerts.valueElsewhere.others', { count: others })] : [])].join(' '),
      }
    }
    case 'untested': {
      const more = count - alert.criteria.length
      return {
        title: t('specs.alerts.untested.title', { count }),
        text: more > 0 ? t('specs.alerts.untested.more', { criteria: alert.criteria.join(', '), count: more }) : t('specs.alerts.untested.text', { criteria: list(alert.criteria) }),
      }
    }
    case 'source_changed':
      return { title: t('specs.alerts.sourceChanged.title', { count }), text: t('specs.alerts.sourceChanged.text') }
    case 'summary_behind': {
      const more = count - alert.gone - alert.titles.length
      const newer = alert.titles.length === 0 ? null : more > 0 ? t('specs.summary.behind.more', { titles: alert.titles.join(', '), count: more }) : t('specs.summary.behind.text', { titles: list(alert.titles), count: alert.titles.length })
      const gone = alert.gone === 0 ? null : t('specs.summary.behind.gone', { count: alert.gone })
      return { title: t('specs.summary.behind.title', { count }), text: [newer, gone].filter((s) => s !== null).join(' ') }
    }
    case 'design_behind': {
      const date = formatDate(alert.since)
      const title = t('specs.featureDesigns.behindTitle')
      if (alert.because === 'requirements') return { title, text: t(alert.source?.kind === 'bugfix' ? 'specs.alerts.designBehind.bugfix' : 'specs.alerts.designBehind.requirements', { date }) }
      const spec = alert.spec?.title ?? ''
      return { title, text: count > 1 ? t('specs.alerts.designBehind.specs', { spec, count: count - 1 }) : t('specs.alerts.designBehind.spec', { spec }) }
    }
    case 'work_behind': {
      const names = alert.items.map((i) => (i.isDone ? t('specs.alerts.workBehind.done', { key: i.key, title: i.title }) : `${i.key} ${i.title}`))
      const more = count - alert.items.length
      return {
        title: t('specs.alerts.workBehind.title', { count }),
        text: more > 0 ? t('specs.alerts.workBehind.more', { items: names.join(', '), count: more }) : t('specs.alerts.workBehind.text', { items: list(names) }),
      }
    }
    case 'ready':
      if (openCases > 0) return { title: t('specs.alerts.ready.title'), text: t(mayApprove ? 'specs.alerts.ready.casesMine' : 'specs.alerts.ready.cases', { count: openCases, number: formatNumber(openCases) }) }
      return { title: t('specs.alerts.ready.title'), text: t(mayApprove ? 'specs.alerts.ready.textMine' : 'specs.alerts.ready.text') }
  }
}

/** Whom the person told, and when. */
export function toldWords(told: NonNullable<PageAlert['told']>, t: Translate): string {
  const when = formatRelative(told.at)
  return told.name ? t('specs.alerts.told', { name: told.name, when }) : t('specs.alerts.toldSomebody', { when })
}

/** What choosing this reason does. */
export const reasonHint = (reason: PageAlertReason, mayEdit: boolean, t: Translate): string =>
  reason === 'not_a_problem' && mayEdit ? t('specs.alerts.reason.forAll') : t('specs.alerts.reason.forMe', { count: PAGE_ALERT_LIMITS.hiddenDays })

/** A line of the history: who hid it, why, for whom, and whether it is there again. */
export function hiddenWords(row: HiddenPageAlert, t: Translate): { what: string; who: string; until: string } {
  const date = formatDate(row.at)
  const reason = t(REASON_KEYS[row.reason])
  const shown = row.shownAgain
  return {
    what: t(KIND_KEYS[row.kind]),
    who: row.by.isMe ? t('specs.alerts.history.byYou', { reason, date }) : t('specs.alerts.history.by', { name: row.by.name ?? t('specs.approvals.someone'), reason, date }),
    until: shown
      ? shown.by
        ? t('specs.alerts.history.shownBy', { name: shown.by, date: formatDate(shown.at) })
        : t('specs.alerts.history.shown', { date: formatDate(shown.at) })
      : row.until === null
        ? t('specs.alerts.history.forAll')
        : t('specs.alerts.history.until', { date: formatDate(row.until) }),
  }
}
