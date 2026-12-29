/** The report about a ready set for a law as a document that `pdfOf` prints (SAF-8). It says what stands in the JSON, for somebody who does not know the program. */
import type { StudioRulesReport, StudioRulesReportRule } from '@nexgile/platform-client'
import { N } from '@nexgile/spec-editor'
import type { JSONContent } from '@tiptap/core'
import type { DocFileDocument, DocFileJob } from '../../doc-files/content.ts'
import { apart } from '../../doc-files/scripts.ts'
import { fileWords, type Translate } from '../../specs/doc-files/words.ts'

const SETS = 'studio.contentRules.sets'
/** Rows of areas that one rule, or the table of all areas, has room for. The JSON names every one. */
const AREAS_SHOWN = 20
const ALL_AREAS_SHOWN = 200

type Line = readonly JSONContent[]
const text = (value: string, ...marks: JSONContent[]): JSONContent => ({ type: N.text, text: value, ...(marks.length > 0 && { marks: marks as { type: string }[] }) })
const bold = (value: string): JSONContent => text(value, { type: N.bold })
const code = (value: string): JSONContent => text(value, { type: N.code })
const link = (value: string, href: string): JSONContent => text(value, { type: N.link, attrs: { href } })
/** The editor takes no text without a letter. */
const inline = (line: Line): JSONContent[] => line.filter(({ type, text: words }) => type !== N.text || words !== '')
const lines = (all: readonly Line[]): JSONContent[] => all.filter((line) => inline(line).length > 0).flatMap((line, at) => [...(at === 0 ? [] : [{ type: N.hardBreak }]), ...inline(line)])
/** What a person wrote, with their own line breaks. */
const typed = (words: string): Line[] => words.split(/\r\n|\r|\n/).map((line) => [text(line.trim())])
const heading = (level: number, words: string): JSONContent => ({ type: N.heading, attrs: { level }, content: [text(words)] })
const paragraph = (...all: Line[]): JSONContent => ({ type: N.paragraph, content: lines(all) })
const table = (head: readonly string[], rows: ReadonlyArray<ReadonlyArray<readonly Line[]>>): JSONContent => ({
  type: N.specTable,
  content: [
    { type: N.specTableRow, content: head.map((words) => ({ type: N.specTableHeader, content: [text(words)] })) },
    ...rows.map((cells) => ({ type: N.specTableRow, content: cells.map((cell) => ({ type: N.specTableCell, content: lines(cell) })) })),
  ],
})

export function reportPdf(report: StudioRulesReport, t: Translate, timeZone: string): { job: DocFileJob; document: DocFileDocument } {
  const w = (key: string, values: Record<string, unknown> = {}) => t(`${SETS}.${key}`, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, typeof value === 'string' ? apart(value) : value])))
  const days = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone })
  const minutes = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone })
  const whole = new Intl.NumberFormat('en')
  const say = new Said(w, (at) => days.format(new Date(at)), (at) => whole.format(at))
  const { set, version } = report
  const title = w('report.title', { set: set.title })
  const made = w('report.made', { time: minutes.format(new Date(report.made_at)), zone: timeZone, name: report.made_by ?? w('report.gone') })
  const json: JSONContent = {
    type: N.doc,
    content: [
      heading(1, w('report.short')), ...report.notes.map((note) => paragraph([text(note)])), say.inShort(report),
      heading(1, w('report.rules')), ...report.rules.flatMap((rule, at) => say.rule(rule, at + 1)),
      heading(1, w('report.versions')), say.versions(report), paragraph([text(w('report.digestAbout', { number: version.number, digest: version.digest }))]),
      heading(1, w('report.areas')), ...say.areas(report),
      heading(1, w('report.projects')), ...say.projects(report),
    ],
  }
  return {
    job: {
      format: 'pdf',
      head: {
        title, subtitles: [report.organization.name, w('report.version', { number: version.number, date: say.day(version.signed_at) }), made], version: '', state: '', project: report.organization.name,
        date: minutes.format(new Date(report.made_at)), label: null, language: 'en-GB', words: fileWords(t), appendices: [],
      },
      items: [{ id: set.id, group: null, title, kind: 'product', revision: version.number, line: null, file: 'document-1.json' }],
      template: null,
    },
    document: { text: { json }, changes: null, comments: [], pictures: {}, links: {}, videos: [] },
  }
}

class Said {
  constructor(
    private readonly w: (key: string, values?: Record<string, unknown>) => string,
    readonly day: (at: string) => string,
    private readonly whole: (count: number) => string,
  ) {}

  private name(name: string | null): string {
    return name ?? this.w('report.gone')
  }
  private counted(key: string, count: number): string {
    return this.w(key, { count, number: this.whole(count) })
  }
  private since(since: StudioRulesReport['set']['since']): string {
    if (!since) return this.w('report.none')
    return since.or_earlier ? this.w('report.sinceOlder', { number: since.number }) : this.w('report.since', { number: since.number, date: this.day(since.at), name: this.name(since.by) })
  }

  inShort({ set, counts }: StudioRulesReport): JSONContent {
    const { lawyer } = set
    const row = (name: string, value: string): Line[][] => [[[bold(name)]], [[text(value)]]]
    return table([this.w('report.what'), this.w('report.known')], [
      row(this.w('report.place'), set.law),
      row(this.w('report.asOf'), this.day(`${set.as_of}T12:00:00.000Z`)),
      row(this.w('report.inUse'), this.since(set.since)),
      row(this.w('report.lawyer'), lawyer ? this.w('report.lawyerYes', { name: lawyer.name, date: this.day(`${lawyer.on}T12:00:00.000Z`) }) : this.w('report.lawyerNo')),
      ...(['kept', 'not_kept', 'needs_answer', 'not_known', 'not_ours'] as const).filter((state) => counts[state] > 0).map((state) => row(this.w(`state.${state}`), this.whole(counts[state]))),
    ])
  }

  rule(rule: StudioRulesReportRule, at: number): JSONContent[] {
    const { answer } = rule
    const facts: Array<[string, Line[]]> = [
      [this.w('report.place'), [[link(rule.place, rule.url)]]],
      [this.w('report.asks'), [[text(rule.law)]]],
      [this.w('report.here'), [[text(rule.here)]]],
      [this.w('report.state'), [[bold(this.w(`state.${rule.state}`))], [text(rule.why ?? '')]]],
      ...(rule.since ? [[this.w('report.holds'), [[text(this.since(rule.since))]]] satisfies [string, Line[]]] : []),
      ...(rule.question === null ? [] : [[this.w('report.question'), [[text(rule.question)]]] satisfies [string, Line[]]]),
      ...(answer ? [[this.w('report.answer'), [[text(this.w('report.answered', { says: this.w(`says.${answer.says}`), name: this.name(answer.by), date: answer.at === null ? '' : this.day(answer.at) }))], ...typed(answer.words)]] satisfies [string, Line[]]] : []),
      ...(rule.stricter.length > 0 ? [[this.w('report.stricter'), [[text(this.w('report.stricterBy', { who: this.others(rule) }))]]] satisfies [string, Line[]]] : []),
      ...(rule.proof.length > 0 ? [[this.w('report.proof'), this.proof(rule.proof)] satisfies [string, Line[]]] : []),
      [this.w('report.test'), [[text(rule.test.name)], [code(rule.test.file)]]],
    ]
    return [heading(2, `${at}. ${rule.title}`), table([this.w('report.what'), this.w('report.known')], facts.map(([name, value]) => [[[bold(name)]], value]))]
  }

  private others({ stricter }: StudioRulesReportRule): string {
    return [...new Set(stricter.flatMap(({ because }) => because))].map((who) => (who === 'own' ? this.w('report.own') : this.w(`of.${who}.title`))).join(', ')
  }

  private proof(proof: StudioRulesReportRule['proof']): Line[] {
    const areas = new Set(proof.map(({ runtime, area }) => `${runtime}, ${area}`))
    const shown = new Set([...areas].slice(0, AREAS_SHOWN))
    const more = areas.size - shown.size
    return [
      ...proof.filter(({ runtime, area }) => shown.has(`${runtime}, ${area}`)).map((one) => [text(this.w('report.proofLine', { kind: one.title, area: `${one.runtime}, ${one.area}`, what: this.found(one) }))]),
      ...(more > 0 ? [[text(this.counted('report.moreAreas', more))]] : []),
    ]
  }
  private found({ kind, state, count, first, last }: StudioRulesReportRule['proof'][number]): string {
    if (state !== 'there') return this.w(`proofState.${state}`)
    return kind === 'lists' ? this.w('proofState.list', { number: this.whole(count), last: this.day(last!) }) : this.w('proofState.there', { number: this.whole(count), first: this.day(first!), last: this.day(last!) })
  }

  versions({ versions }: StudioRulesReport): JSONContent {
    return table([this.w('report.versionColumn'), this.w('report.written'), this.w('report.reason'), this.w('report.approved')], versions.map((one) => [
      [[bold(String(one.number))], [text(this.day(one.signed_at))]],
      [[text(one.written_by.map((name) => apart(this.name(name))).join(', '))]],
      typed(one.reason),
      typed(this.w('report.approvedOn', { name: this.name(one.approved_by), date: this.day(one.approved_at), words: one.approved_words })),
    ]))
  }

  areas({ areas }: StudioRulesReport): JSONContent[] {
    if (areas.length === 0) return [paragraph([text(this.w('report.noAreas'))])]
    const more = areas.length - ALL_AREAS_SHOWN
    return [
      table([this.w('report.area'), this.w('report.known'), this.w('report.check')], areas.slice(0, ALL_AREAS_SHOWN).map((area) => [
        [[bold(area.runtime)], [text(area.area)]],
        [
          [text(`${this.w('report.areaVersion')}: ${area.version ?? this.w('report.none')}`)],
          ...(area.away
            ? [[text(this.w(`proofState.${area.away}`))]]
            : [
                [text(`${this.w('report.keeps')}: ${area.keeps_days === null ? this.w('report.keepsEver') : this.counted('report.keepsDays', area.keeps_days)}`)],
                ...(area.deleted_runs ? [[text(this.counted('report.deletedRuns', area.deleted_runs))]] : []),
                [text(`${this.w('report.newestList')}: ${area.list ? this.w('proofState.list', { number: this.whole(area.list.number), last: this.day(area.list.at) }) : this.w('report.none')}`)],
                ...(area.list ? [[code(area.list.digest)]] : []),
                [text(`${this.w('report.counted')}: ${this.day(area.counted_at!)}`)],
              ]),
        ],
        [[code(area.check)], ...(area.runs ? [[link(this.w('report.cases'), area.runs)]] : [])],
      ])),
      ...(more > 0 ? [paragraph([text(this.counted('report.moreAreas', more))])] : []),
    ]
  }

  projects({ projects }: StudioRulesReport): JSONContent[] {
    if (projects.length === 0) return [paragraph([text(this.w('report.noProjects'))])]
    return [table([this.w('report.project'), this.w('report.groups')], projects.map(({ title, version, alike, different, notKnown }) => [
      [[bold(title)], [text(version)]],
      alike + different + notKnown === 0
        ? [[text(this.w('report.noGroups'))]]
        : ([['different', different], ['alike', alike], ['notKnown', notKnown]] as const).filter(([, count]) => count > 0).map(([key, count]) => [text(this.counted(`report.${key}`, count))]),
    ]))]
  }
}
