/**
 * The report for a time as a document that `pdfOf` prints (GRD-1). An auditor reads the first two pages: how many rules of each set held, and every one
 * that did not or that nobody has proven. Behind them stand all rules, all points of the standard, who approved what, and which days are missing.
 */
import type { StudioPeriodRequests, StudioPeriodRule, StudioPeriodSet, StudioRulesPeriod } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import type { JSONContent } from '@tiptap/core'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { apart } from '../../doc-files/scripts.ts'
import { fileWords, type Translate } from '../../specs/doc-files/words.ts'
import { proofLine } from './period-json.ts'
import { bold, code, heading, type Line, link, paragraph, table, text, typed } from './pdf-blocks.ts'

const SETS = 'studio.contentRules.sets'
/** Rows that a table of areas has room for. The files beside the PDF name every one. */
const AREAS_SHOWN = 200
/** Areas in the row of one rule. */
const AREAS_OF_RULE = 5
const MISSING_SHOWN = 10
/** Times without a word that stand in one line. */
const RANGES_SHOWN = 3
/** Areas that stand once above many rules. */
const AREAS_TOGETHER = 20
/** Requests of people that the PDF names, those that are late first. */
const REQUESTS_SHOWN = 100
/** What somebody has to look at before they sign anything. */
const OPEN = ['broken', 'not_proven', 'needs_answer', 'exceptions'] as const
/** From so many rules on that miss nothing but the same days, these days stand there once and not in the row of each rule. */
const TOGETHER = 3

/** It held on every day of which somebody told, and of some days nobody did. */
const missesDaysOnly = ({ verdict, areas }: StudioPeriodRule): boolean => verdict === 'not_proven' && areas.some(({ right }) => right > 0) && areas.some(({ missing }) => missing > 0)

export function periodPdf(report: StudioRulesPeriod, t: Translate, timeZone: string): { job: DocFileJob; document: DocFileDocument } {
  const w = (key: string, values: Record<string, unknown> = {}) => t(`${SETS}.${key}`, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? apart(value) : value])))
  const minutes = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone })
  const say = new Said(t, w, report, new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone }), new Intl.NumberFormat('en'))
  const { sets, version } = report
  const title = w('period.title', { sets: sets.map((set) => set.title).join(', ') })
  const made = w('report.made', { time: minutes.format(new Date(report.made_at)), zone: timeZone, name: report.made_by ?? w('report.gone') })
  const json: JSONContent = {
    type: N.doc,
    content: [
      heading(1, w('period.summary')), ...report.notes.map((note) => paragraph([text(note)])), say.time(report), say.summary(sets),
      heading(1, w('period.open')), ...sets.flatMap((set) => say.open(set, sets.length > 1)),
      ...sets.flatMap((set) => say.set(set)),
      ...(report.requests ? say.requests(report.requests) : []),
      heading(1, w('report.versions')), say.versions(report), paragraph([text(w('report.digestAbout', { number: version.number, digest: version.digest }))]),
      heading(1, w('report.areas')), ...say.areas(report),
    ],
  }
  return {
    job: {
      format: 'pdf',
      head: {
        title, subtitles: [report.organization.name, w('period.time', { from: say.date(report.from), to: say.date(report.to) }), ...(report.runtime === null ? [] : [w('period.oneRuntime', { name: report.runtime })]), made], version: '', state: '', project: report.organization.name,
        date: minutes.format(new Date(report.made_at)), label: null, language: 'en-GB', words: fileWords(t), appendices: [],
      },
      items: [{ id: 'period', group: null, title, kind: 'product', revision: version.number, line: null, file: 'document-1.json' }],
      template: null,
    },
    document: { text: { json }, changes: null, comments: [], pictures: {}, links: {}, videos: [] },
  }
}

const days = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' })

class Said {
  constructor(
    private readonly t: Translate,
    private readonly w: (key: string, values?: Record<string, unknown>) => string,
    private readonly report: StudioRulesPeriod,
    private readonly dayOf: Intl.DateTimeFormat,
    private readonly numbers: Intl.NumberFormat,
  ) {}

  /** A day of an area, which has no time zone of ours. */
  date(day: string): string {
    return days.format(new Date(`${day}T12:00:00.000Z`))
  }
  private name(name: string | null): string {
    return name ?? this.w('report.gone')
  }
  private counted(key: string, count: number, values: Record<string, unknown> = {}): string {
    return this.w(key, { count, number: this.numbers.format(count), ...values })
  }
  private row(name: string, ...value: Line[]): Line[][] {
    return [[[bold(name)]], value]
  }

  time({ from, to, last_whole_day: last, areas, version }: StudioRulesPeriod): JSONContent {
    const missing = areas.filter((area) => area.missing.length > 0).length
    return table([this.w('report.what'), this.w('report.known')], [
      this.row(this.w('period.timeName'), [text(this.w('period.time', { from: this.date(from), to: this.date(to) }))], ...(last === to ? [] : [[text(last === null ? this.w('period.noneOver') : this.w('period.overUntil', { date: this.date(last) }))]])),
      this.row(this.w('report.versionColumn'), [text(this.w('report.version', { number: version.number, date: this.dayOf.format(new Date(version.signed_at)) }))]),
      this.row(this.w('period.areas'), [text(this.counted('period.areaCount', areas.length))], ...(missing > 0 ? [[text(this.counted('period.areasMissing', missing))]] : [])),
    ])
  }

  summary(sets: readonly StudioPeriodSet[]): JSONContent {
    const verdicts = ['held', 'said', ...OPEN.toReversed(), 'not_ours'] as const
    return table([this.w('period.verdictColumn'), ...sets.map(({ title }) => title)], [
      ...verdicts.filter((verdict) => sets.some(({ counts }) => counts[verdict] > 0)).map((verdict) => [[[bold(this.w(`period.verdict.${verdict}`))]], ...sets.map((set) => this.countOf(set, verdict))]),
      [[[bold(this.w('report.count'))]], ...sets.map(({ rules }) => [[text(this.numbers.format(rules.length))]])],
    ])
  }

  /** How many rules, and of those that are not proven how many miss nothing but some days. */
  private countOf({ counts, rules }: StudioPeriodSet, verdict: keyof StudioPeriodSet['counts']): Line[] {
    const held = verdict === 'not_proven' ? rules.filter(missesDaysOnly).length : 0
    return [[text(this.numbers.format(counts[verdict]))], ...(held > 0 ? [[text(this.counted('period.onToldDays', held))]] : [])]
  }

  open({ title, rules }: StudioPeriodSet, isOneOfMany: boolean): JSONContent[] {
    const together = rules.filter(missesDaysOnly)
    const alone = OPEN.flatMap((verdict) => rules.filter((rule) => rule.verdict === verdict && (together.length < TOGETHER || !together.includes(rule))))
    return [
      ...(isOneOfMany ? [heading(2, title)] : []),
      ...(alone.length === 0 && together.length < TOGETHER ? [paragraph([text(this.w('period.nothingOpen'))])] : []),
      ...(alone.length > 0 ? [this.rules(alone)] : []),
      ...(together.length >= TOGETHER ? this.together(together) : []),
    ]
  }

  /** The days once, and then the rules. */
  private together(rules: readonly StudioPeriodRule[]): JSONContent[] {
    const named = new Set(rules.flatMap(({ areas }) => areas.filter(({ missing }) => missing > 0).map(({ runtime, area }) => `${runtime}\n${area}`)))
    const areas = this.report.areas.filter(({ runtime, area }) => named.has(`${runtime.name}\n${area}`))
    const more = areas.length - AREAS_TOGETHER
    return [
      paragraph([text(this.counted('period.onlyMissing', rules.length))]),
      ...areas.slice(0, AREAS_TOGETHER).map(({ runtime, area, missing }) => paragraph([text(this.w('period.areaDays', { runtime: runtime.name, area, days: this.ranges(missing) }))])),
      ...(more > 0 ? [paragraph([text(this.counted('period.moreAreas', more))])] : []),
      table([this.w('period.point'), this.w('period.rule')], rules.map((rule) => [[[link(rule.place, rule.url)]], [[bold(rule.title)]]])),
    ]
  }

  private ranges(missing: StudioRulesPeriod['areas'][number]['missing']): string {
    const more = missing.length - RANGES_SHOWN
    return [...missing.slice(0, RANGES_SHOWN).map(({ from, to }) => (from === to ? this.date(from) : this.w('period.time', { from: this.date(from), to: this.date(to) }))), ...(more > 0 ? [this.counted('period.more', more)] : [])].join('; ')
  }

  /** "2 days of which nobody told", with the days where the report knows them. */
  private missing({ runtime, area, missing }: StudioPeriodRule['areas'][number]): string {
    const days = this.counted('period.missingDays', missing)
    const which = this.report.areas.find((one) => one.runtime.name === runtime && one.area === area)?.missing ?? []
    return which.length === 0 ? days : this.w('period.missingWhich', { days, which: this.ranges(which) })
  }

  set(set: StudioPeriodSet): JSONContent[] {
    const { lawyer, in_use: since, lists } = set
    return [
      heading(1, set.title),
      table([this.w('report.what'), this.w('report.known')], [
        this.row(this.w('report.place'), [text(set.law)], [text(set.standard === null ? '' : this.w('period.standard', { edition: set.standard }))]),
        this.row(this.w('period.read'), [text(this.w('period.readOn', { date: this.date(set.as_of), name: set.read_by }))]),
        this.row(this.w('report.lawyer'), [text(lawyer ? this.w('report.lawyerYes', { name: lawyer.name, date: this.date(lawyer.on) }) : this.w('report.lawyerNo'))]),
        this.row(this.w('report.inUse'), [text(since.or_earlier ? this.w('report.sinceOlder', { number: since.number }) : this.w('report.since', { number: since.number, date: this.dayOf.format(new Date(since.at)), name: this.name(since.by) }))]),
        ...(lists ? [this.row(this.w('period.points'), ...(['product', 'to_set', 'yours', 'not_touched'] as const).map((list) => [text(`${this.w(`period.list.${list}`)}: ${this.numbers.format(lists[list])}`)]))] : []),
      ]),
      heading(2, this.w('report.rules')), this.rules(set.rules),
      ...(set.points.length > 0 ? [heading(2, this.w('period.points')), this.points(set)] : []),
    ]
  }

  private rules(rules: readonly StudioPeriodRule[]): JSONContent {
    return table([this.w('period.point'), this.w('period.rule'), this.w('report.state'), this.w('period.proof')], rules.map((rule) => [
      [[link(rule.place, rule.url)]],
      [[bold(rule.title)], [text(rule.wanted === null ? '' : this.w('period.wanted', { what: rule.wanted }))], [text(rule.is_own ? this.w('period.ownNumber') : '')]],
      [[bold(this.w(`period.verdict.${rule.verdict}`))], [text(rule.why ?? '')]],
      this.proof(rule),
    ]))
  }

  private proof({ proof, areas, answer, question, verdict }: StudioPeriodRule): Line[] {
    const wrong = verdict === 'broken' || verdict === 'not_proven' ? areas.filter((area) => area.wrong + area.missing > 0) : []
    const more = wrong.length - AREAS_OF_RULE
    return [
      ...(question === null ? [] : [[text(question)]]),
      ...(answer ? [[text(this.w('report.answered', { says: this.w(`says.${answer.says}`), name: this.name(answer.by), date: answer.on ? this.date(answer.on) : answer.at ? this.dayOf.format(new Date(answer.at)) : '' }))], ...typed(answer.words)] : []),
      ...proof.map((one) => [text(proofLine(this.t, one.kind, one.count, one.exceptions, (number) => this.numbers.format(number)))]),
      ...wrong.slice(0, AREAS_OF_RULE).flatMap((area) => [
        [bold(`${area.runtime}, ${area.area}`)],
        ...(area.wrong > 0 ? [[text(this.counted('period.wrongDays', area.wrong, { date: this.date(area.wrong_days[0]!) }))], [text(area.words === null ? '' : this.w('period.itWas', { what: area.words }))]] : []),
        ...(area.missing > 0 ? [[text(this.missing(area))]] : []),
        ...(area.changed ? [[text(this.w(area.changed.by === null ? 'period.changed' : 'period.changedBy', { date: this.dayOf.format(new Date(area.changed.at)), how: this.w(`period.how.${area.changed.how}`), name: area.changed.by ?? '' }))]] : []),
      ]),
      ...(more > 0 ? [[text(this.counted('period.moreAreas', more))]] : []),
    ]
  }

  private points({ points }: StudioPeriodSet): JSONContent {
    return table([this.w('period.point'), this.w('period.inOurWords'), this.w('period.whose'), this.w('report.state')], points.map(({ id, title, list, verdict, answer }) => [
      [[bold(id)]], [[text(title)], ...(answer ? typed(answer.words) : [])], [[text(this.w(`period.list.${list}`))]], [[text(verdict === null ? '' : this.w(`period.verdict.${verdict}`))]],
    ]))
  }

  requests({ count, late, open, list, more, untold }: StudioPeriodRequests): JSONContent[] {
    const rest = more + Math.max(0, list.length - REQUESTS_SHOWN)
    return [
      heading(1, this.w('period.requests')), paragraph([text(this.w('period.requestsAbout'))]),
      paragraph([text(count === 0 ? this.w('period.request.none') : [this.counted('period.request.count', count), this.counted('period.request.lateCount', late), this.counted('period.request.openCount', open)].join(' '))]),
      ...(count === 0 ? [] : [table([this.w('period.request.name'), this.w('period.csv.came'), this.w('period.csv.due'), this.w('period.csv.request.answered'), this.w('period.csv.done')], list.slice(0, REQUESTS_SHOWN).map((one) => [
        [[bold(this.w('period.request.number', { number: one.number, what: one.title }))], [text(`${one.runtime}, ${one.area}`)]],
        [[text(this.date(one.came))]],
        [[text(this.date(one.due))]],
        [[one.late ? bold(this.w('period.request.late')) : text(one.answered === null ? this.w('period.request.open') : this.date(one.answered))], ...(one.late && one.answered !== null ? [[text(this.date(one.answered))]] : []), ...(one.answer === null ? [] : [[text(this.w(`request.answer.${one.answer}`))]])],
        [[text(one.done === null ? '' : this.date(one.done))]],
      ]))]),
      ...(rest > 0 ? [paragraph([text(this.counted('period.request.more', rest))])] : []),
      ...(untold > 0 ? [paragraph([text(this.counted('period.request.untold', untold))])] : []),
    ]
  }

  versions({ versions }: StudioRulesPeriod): JSONContent {
    return table([this.w('report.versionColumn'), this.w('report.written'), this.w('report.reason'), this.w('report.approved')], versions.map((one) => [
      [[bold(String(one.number))], [text(this.dayOf.format(new Date(one.signed_at)))]],
      [[text(one.written_by.map((name) => apart(this.name(name))).join(', '))]],
      typed(one.reason),
      typed(this.w('report.approvedOn', { name: this.name(one.approved_by), date: this.dayOf.format(new Date(one.approved_at)), words: one.approved_words })),
    ]))
  }

  areas({ areas }: StudioRulesPeriod): JSONContent[] {
    if (areas.length === 0) return [paragraph([text(this.w('period.why.no_area'))])]
    const more = areas.length - AREAS_SHOWN
    return [
      table([this.w('report.area'), this.w('period.toldDays'), this.w('period.missing'), this.w('report.check')], areas.slice(0, AREAS_SHOWN).map((area) => [
        [[bold(area.runtime.name)], [text(area.area)], [text(area.is_there ? '' : this.w('period.gone'))]],
        [[text(this.numbers.format(area.days))]],
        area.kept_back ? [[text(this.w('proofState.kept_back'))]] : area.missing.length === 0 ? [[text(this.w('period.noneMissing'))]] : [
          ...area.missing.slice(0, MISSING_SHOWN).map(({ from, to }) => [text(from === to ? this.date(from) : this.w('period.time', { from: this.date(from), to: this.date(to) }))]),
          ...(area.missing.length > MISSING_SHOWN ? [[text(this.counted('period.moreTimes', area.missing.length - MISSING_SHOWN))]] : []),
        ],
        [[code(area.check)], ...(area.evidence ? [[link(this.w('period.evidence'), area.evidence)]] : [])],
      ])),
      ...(more > 0 ? [paragraph([text(this.counted('period.moreAreas', more))])] : []),
    ]
  }
}
