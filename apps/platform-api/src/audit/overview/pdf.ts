/** The overview of the audit log on paper (SEE-6): the numbers of a time, what was worth a look with who has seen it, and whether the log is whole. */
import { type AuditLooks, type AuditOverview, type AuditOverviewSums, type AuditSeal, auditTargetName, lookWords, sealWords } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import type { JSONContent } from '@tiptap/core'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { apart } from '../../doc-files/scripts.ts'
import { fileWords, type Translate } from '../../specs/doc-files/words.ts'
import type { AuditFilters } from '../search.ts'
import { bold, heading, paragraph, table, text, typed } from '../../studio/content-rules/pdf-blocks.ts'

const KEY = 'web.settings.audit'

export interface OverviewPaper {
  org: { name: string }
  overview: AuditOverview
  looks: AuditLooks
  seal: AuditSeal
  filters: AuditFilters
  /** The name of the person or the token of the filter, when somebody has one. */
  filterName: string | null
  /** Who saved it. Null: a program did, or somebody without a name. */
  by: string | null
  at: Date
}

export function overviewPdf({ org, overview, looks, seal, filters, filterName, by, at }: OverviewPaper, words: Translate): { job: DocFileJob; document: DocFileDocument } {
  const own = (key: string, values: Record<string, unknown> = {}) => words(`${KEY}.${key}`, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? apart(value) : value])))
  const ownIfAny = (key: string) => (own(key) === `${KEY}.${key}` ? null : own(key))
  const numbers = new Intl.NumberFormat('en')
  const number = (value: number) => numbers.format(value)
  const inZone = (timeZone: string, options: Intl.DateTimeFormatOptions) => {
    const format = new Intl.DateTimeFormat('en-GB', { ...options, timeZone })
    return (time: string | Date) => format.format(new Date(time))
  }
  const [moment, date] = [inZone(overview.timeZone, { dateStyle: 'medium', timeStyle: 'short' }), inZone(overview.timeZone, { dateStyle: 'medium' })]
  const lastDay = (to: string) => date(new Date(Date.parse(to) - 1))
  /** As on the page: what is not quite everything never reads as 100, and what is there never as 0. */
  const share = (part: number, all: number) => {
    if (all === 0) return '–'
    const thousandths = Math.round((part * 1000) / all)
    return `${((part < all && thousandths === 1000 ? 999 : part > 0 && thousandths === 0 ? 1 : thousandths) / 10).toFixed(1)} %`
  }
  const { sums, before } = overview
  const well = ({ events, denied, failed }: AuditOverviewSums) => share(events - denied - failed, events)
  const row = (name: string, now: string, then: string) => [[[bold(own(`overview.${name}`))]], [[text(now)]], [[text(then)]]]
  const counted = (name: string, of: (all: AuditOverviewSums) => number) => row(name, number(of(sums)), before ? number(of(before.sums)) : '–')
  const zone = inZone(looks.timeZone, { dateStyle: 'medium', timeStyle: 'short' })
  const day = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
  const country = new Intl.DisplayNames('en', { type: 'region' })
  const say = {
    t: own, number, moment: zone,
    day: (one: string) => day.format(new Date(`${one}T12:00:00Z`)), country: (code: string) => country.of(code) ?? code,
  }
  const state = sealWords(seal, { ...say, moment })
  const parts = (lines: ReadonlyArray<readonly [name: string, events: number]>) =>
    table([own('overview.paper.what'), own('overview.events'), own('overview.share')], lines.map(([name, events]) => [[[text(name)]], [[text(number(events))]], [[text(share(events, sums.events))]]]))
  const title = own('overview.paper.title')
  const time = own('overview.paper.time', { from: date(overview.from), to: lastDay(overview.to), zone: overview.timeZone })
  const chosen = ([
    ['kind', filters.kind && own(`kind.${filters.kind}`)], ['action', filters.actions.join(', ')], ['actor', filterName ?? filters.actorId ?? filters.actorType],
    ['outcome', filters.outcome && own(filters.outcome === 'denied' ? 'overview.denied' : `outcome.${filters.outcome}`)], ['targetType', filters.targetType && auditTargetName(filters.targetType, ownIfAny)], ['targetId', filters.targetId],
  ] as const).filter((one): one is readonly [typeof one[0], string] => Boolean(one[1]))
  const content: JSONContent[] = [
    ...(chosen.length > 0 ? [paragraph([text(own('overview.paper.filters', { filters: chosen.map(([name, value]) => `${own(`filters.${name}`)}: ${value}`).join(', ') }))])] : []),
    heading(1, own('overview.paper.numbers')),
    table([own('overview.paper.what'), own('overview.paper.now'), before ? own('overview.paper.before', { from: date(before.from), to: moment(before.to) }) : own('overview.noBefore')], [
      counted('events', (all) => all.events), row('well', well(sums), before ? well(before.sums) : '–'), counted('denied', (all) => all.denied), counted('failed', (all) => all.failed),
      counted('people', (all) => all.people), counted('programs', (all) => all.programs),
    ]),
    ...(sums.events === 0 ? [paragraph([text(own('overview.empty'))])] : [
      heading(1, own(`overview.by.${overview.step}`)),
      table([own('overview.paper.when'), own('overview.events'), own('overview.notWell')], overview.times.map(({ from, to, events, notWell }) => [
        [[text(overview.step === 'day' ? date(from) : own('overview.paper.span', { from: date(from), to: lastDay(to) }))]], [[text(number(events))]], [[text(number(notWell))]],
      ])),
      heading(1, own('overview.byKind')), parts(overview.kinds.map(({ kind, events }) => [own(`kind.${kind}`), events] as const)),
      heading(1, own('overview.byTarget')),
      parts([
        ...overview.targets.map(({ type, events }) => [auditTargetName(type, ownIfAny), events] as const),
        ...(overview.otherTargets.types > 0 ? [[own('overview.otherTargets', { count: overview.otherTargets.types }), overview.otherTargets.events] as const] : []),
      ]),
    ]),
    heading(1, own('look.title')),
    ...(looks.items.length === 0 ? [paragraph([text(own('look.none'))])] : [table([own('look.when'), own('look.column.what'), own('look.column.why'), own('look.column.seen')], looks.items.map((look) => {
      const { what, why } = lookWords(look, say)
      return [[[text(zone(look.at))]], [[text(what)]], [[text(why)]], look.seen === null ? [[text(own('look.unseen'))]] : [[text(own('look.seenOn', { name: look.seen.by?.name ?? own('look.gone'), time: zone(look.seen.at) }))], ...typed(look.seen.note)]]
    }))]),
    ...(looks.more > 0 ? [paragraph([text(own('look.more', { count: looks.more }))])] : []),
    paragraph([text(own('look.about'))]),
    heading(1, own('seal.title')), ...[state.headline, ...state.lines].map((line, at) => paragraph([at === 0 ? bold(line) : text(line)])),
  ]
  return {
    job: {
      format: 'pdf',
      head: {
        title, subtitles: [org.name, time, own('overview.paper.made', { time: moment(at), name: by ?? own('look.program') })], version: '', state: '', project: org.name, date: moment(at), label: null, language: 'en-GB', words: fileWords(words), appendices: [],
      },
      items: [{ id: 'overview', group: null, title, kind: 'product', revision: 1, line: null, file: 'document-1.json' }],
      template: null,
    },
    document: { text: { json: { type: N.doc, content } }, changes: null, comments: [], pictures: {}, links: {}, videos: [] },
  }
}
