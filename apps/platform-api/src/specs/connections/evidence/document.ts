/**
 * The file of evidence (LNK-4) as a document: a part for each requirement with its sentence, who agreed, where it comes from, who asked
 * for it, its design, the work, the pull requests, the code and the tests, and what is missing; at the end by whom, when and from which
 * versions it was made, and the number that belongs to these words. Pure.
 *
 * It is written for somebody who does not know the application: whole sentences, whole dates, no mark that has to be learned. A source
 * that whoever makes the file may not open is said to be there, and nothing else of it.
 */
import { createHash } from 'node:crypto'
import type { JSONContent } from '@tiptap/core'
import { codeTodayWords, openPointKey, type ConnectionEdge, type ConnectionKind, type ConnectionMeaning, type Connections, type EvidenceCode, type EvidencePaper, type OldSpecDifference, type OldSpecHandbookSide, type OpenConnectionNode, type OpenPointState, type RequirementSource } from '@nexgile/platform-client'
import { connectionsSummary } from '@nexgile/shared/specs/connections-summary'
import { clockOf } from '@nexgile/file-readers/transcript-text'
import { N } from '@nexgile/spec-editor'
import { writtenAnchorId, type SourceAnchor } from '@nexgile/spec-model'
import { onPaper, unmarked } from '../../../languages/in-place.ts'
import type { DocFileDocument, DocFileJob } from '../../../doc-files/content.ts'
import { fileWords, languageTag, sourceKindWord, sourceWord, type Translate } from '../../doc-files/words.ts'
import { idOf } from '../refs.ts'
import type { DecidedPoint, DecidedWork, OtherSide } from './decided.ts'
import { partWord, type Evidence, type EvidenceDocument, type EvidencePart } from './facts.ts'

type Line = readonly JSONContent[]
const text = (value: string, ...marks: JSONContent[]): JSONContent => ({ type: N.text, text: value, ...(marks.length > 0 ? { marks: marks as { type: string }[] } : {}) })
const bold = (value: string): JSONContent => text(value, { type: N.bold })
const code = (value: string): JSONContent => text(value, { type: N.code })
const link = (value: string, href: string | undefined): JSONContent => (href && /^https?:\/\//.test(href) ? text(value, { type: N.link, attrs: { href } }) : text(value))
const inline = (nodes: Line): JSONContent[] => nodes.filter((n) => n.type !== N.text || n.text !== '')
const lines = (all: readonly Line[]): JSONContent[] => all.filter((l) => l.length > 0).flatMap((l, n) => (n === 0 ? inline(l) : [{ type: N.hardBreak }, ...inline(l)]))
const heading = (level: number, words: string): JSONContent => ({ type: N.heading, attrs: { level }, content: inline([text(words)]) })
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: N.paragraph, content: inline(content) })
/** What is said of each thing in a row of its own: its name, then a line for each fact. */
const table = (head: readonly [string, string], rows: ReadonlyArray<readonly [string, readonly Line[]]>): JSONContent => ({
  type: N.specTable,
  content: [
    { type: N.specTableRow, content: head.map((h) => ({ type: N.specTableHeader, content: inline([text(h)]) })) },
    ...rows.map(([name, said]) => ({ type: N.specTableRow, content: [{ type: N.specTableCell, content: [bold(name)] }, { type: N.specTableCell, content: lines(said) }] })),
  ],
})

const flat = (words: string): string => words.replace(/\s+/g, ' ').trim()
/** So much of an answer is enough to know what it says. */
const ANSWER_CHARS = 300
const linesName = (at: { path: string; lineFrom: number; lineTo: number }): string => `${at.path}:${at.lineFrom}${at.lineTo === at.lineFrom ? '' : `-${at.lineTo}`}`
/** As a host shows a commit, and long enough to name one of a very large repository. */
const COMMIT_CHARS = 12

const ITEM_KEYS: Readonly<Record<string, string>> = {
  backlog: 'specs.workItems.status.backlog',
  ready: 'specs.workItems.status.ready',
  blocked: 'specs.workItems.status.blocked',
  in_progress: 'specs.workItems.status.inProgress',
  in_review: 'specs.workItems.status.inReview',
  done: 'specs.workItems.status.done',
  canceled: 'specs.workItems.status.canceled',
}
const PULL_KEYS: Readonly<Record<string, string>> = {
  open: 'specs.connections.evidence.file.pull.open',
  draft: 'specs.connections.evidence.file.pull.draft',
  merged: 'specs.connections.evidence.file.pull.merged',
  closed: 'specs.connections.evidence.file.pull.closed',
}
/** Code that does not show what the text says now: what is said beside its lines, and among what is missing. */
const CODE_DOUBTS: Readonly<Record<string, { fact: string; missing: string }>> = {
  gone: { fact: 'specs.connections.state.codeGone', missing: 'specs.connections.evidence.file.missing.codeGone' },
  changed: { fact: 'specs.connections.state.codeChanged', missing: 'specs.connections.evidence.file.missing.codeChanged' },
  earlier: { fact: 'specs.connections.state.codeEarlier', missing: 'specs.connections.evidence.file.missing.codeEarlier' },
}
const RESULT_KEYS = {
  pass: 'specs.connections.evidence.file.test.pass',
  fail: 'specs.connections.evidence.file.test.fail',
  blocked: 'specs.connections.evidence.file.test.blocked',
} as const
const HANDBOOK_KEYS: Readonly<Record<OldSpecDifference['kind'], string>> = {
  value: 'specs.connections.evidence.file.handbook.value',
  condition: 'specs.connections.evidence.file.handbook.condition',
  period: 'specs.connections.evidence.file.handbook.period',
  only_code: 'specs.connections.evidence.file.handbook.silent',
  only_handbook: 'specs.connections.evidence.file.handbook.only',
}
const BUG_KEYS: Readonly<Record<string, string>> = {
  unresolved: 'specs.tests.bugs.status.unresolved',
  planned: 'specs.tests.bugs.status.planned',
  declined: 'specs.tests.bugs.status.declined',
  resolved: 'specs.tests.bugs.status.resolved',
}
const DECIDED_KEYS = {
  code_wrong: 'specs.connections.evidence.file.point.fix',
  text_wrong: 'specs.connections.evidence.file.decided.textWrong',
  not_a_difference: 'specs.connections.evidence.file.decided.same',
  unknown: 'specs.connections.evidence.file.point.decided',
} as const
/** How it ended: a point that somebody settled was decided, or closed without a decision. */
const POINT_KEYS: Readonly<Record<OpenPointState, string>> = {
  open: 'specs.connections.evidence.file.source.point.open',
  proposed: 'specs.connections.evidence.file.source.point.open',
  decided: 'specs.connections.evidence.file.source.point.decided',
  confirmed: 'specs.connections.evidence.file.source.point.confirmed',
  wrong: 'specs.connections.evidence.file.source.point.wrong',
  dismissed: 'specs.connections.evidence.file.source.point.dismissed',
}
const DOCUMENT_KEYS: Readonly<Record<string, string>> = {
  requirements: 'specs.connections.evidence.file.kind.requirements',
  bugfix: 'specs.connections.evidence.file.kind.bugfix',
  design: 'specs.connections.evidence.file.kind.design',
  tasks: 'specs.connections.evidence.file.kind.tasks',
}

export interface EvidenceWords {
  t: Translate
  timeZone: string
  /** Whether the lines of code themselves go with it. */
  code?: EvidenceCode
}
export interface EvidenceFile {
  job: DocFileJob
  document: DocFileDocument
  /** The number at its end: `7F3A 91C2 …`. */
  number: string
  /** Every word of it, for whoever looks for what must not leave. */
  words: string
}

/** The number of a file is made from its words: it is another one as soon as one letter is. The sign that holds a name in its place is none (`languages/in-place.ts`). */
export function checkNumber(content: JSONContent, head: readonly string[]): string {
  const hash = createHash('sha256').update(unmarked(JSON.stringify([head, wordsOf(content)]))).digest('hex')
  return hash.slice(0, 32).toUpperCase().match(/.{4}/g)!.join(' ')
}
const wordsOf = (node: JSONContent): string[] => [...(node.text === undefined ? [] : [node.text]), ...(node.content ?? []).flatMap(wordsOf)]

/** The number of a place as the text writes it. */
const numberOf = (place: SourceAnchor): string => writtenAnchorId(place.id).id

export const evidenceFile = (of: Evidence, paper: EvidencePaper, words: EvidenceWords): EvidenceFile => onPaper(of, (held) => fileOf(held, paper, words))

function fileOf(of: Evidence, paper: EvidencePaper, { t, timeZone, code: codeAs = 'place' }: EvidenceWords): EvidenceFile {
  const days = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone })
  const minutes = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone })
  const say = new Said(of, t, (at) => days.format(typeof at === 'string' ? new Date(at) : at), codeAs === 'lines')
  const madeAt = t('specs.connections.evidence.file.at', { time: minutes.format(of.madeAt), zone: timeZone })

  const title = t('specs.connections.evidence.file.title', { name: of.of ? `${of.name} ${numberOf(of.of)}` : of.name })
  const subtitles = [`${of.project.name} (${of.project.key}), ${of.org}`, t('specs.connections.evidence.file.madeByOn', { name: of.madeBy, at: madeAt })]
  const content: JSONContent[] = [
    // a document that begins with a heading gets no title of its own: the file has one already
    heading(1, t('specs.connections.evidence.file.inShort')),
    paragraph(text(connectionsSummary(of.whole, { t, locale: 'en', day: say.day, isFile: true }))),
    ...say.unlike(),
    ...say.untested(),
    ...of.parts.flatMap((part) => say.part(part)),
    ...(of.rest.length === 0 ? [] : [heading(1, t('specs.connections.evidence.file.rest')), table([t('specs.connections.evidence.file.what'), t('specs.connections.evidence.file.known')], [[t('specs.connections.evidence.file.row.source'), of.rest.flatMap((s) => say.source(s, undefined, true))]])]),
    heading(1, t('specs.connections.evidence.file.about')),
  ]
  const about = (number: string): JSONContent[] => [
    table(
      [t('specs.connections.evidence.file.what'), t('specs.connections.evidence.file.known')],
      [
        [t('specs.connections.evidence.file.madeBy'), [[text(of.madeBy)]]],
        [t('specs.connections.evidence.file.madeAt'), [[text(madeAt)]]],
        [t('specs.connections.evidence.file.madeFrom'), say.versions()],
        ...(say.leavesCodeOut() ? [[t('specs.connections.evidence.file.row.notInIt'), [[text(t('specs.connections.evidence.file.noLines'))]]] as const] : []),
        ...(number === '' ? [] : [[t('specs.connections.evidence.file.number'), [[bold(number)]]] as const]),
      ],
    ),
    paragraph(text(t('specs.connections.evidence.file.howToCheck'))),
  ]
  const number = checkNumber({ type: N.doc, content: [...content, ...about('')] }, [title, ...subtitles])
  const json: JSONContent = { type: N.doc, content: [...content, ...about(number)] }
  const words = [title, ...subtitles, ...wordsOf(json)].join('\n')
  const date = days.format(of.madeAt)
  return {
    number,
    words,
    document: { text: { json }, changes: null, comments: [], pictures: {}, links: {}, videos: [] },
    job: {
      format: 'pdf',
      head: {
        title,
        subtitles,
        version: number,
        state: '',
        project: of.project.name,
        date,
        label: null,
        language: languageTag(of.parts.map((p) => p.place?.text ?? '').join('\n').slice(0, 20_000)),
        words: fileWords(t),
        appendices: [],
        paper,
        ...(of.parts.length === 1 ? { hasContents: false as const } : {}),
      },
      items: [{ id: of.page.id, group: null, title, kind: 'product', revision: of.page.revision, line: null, file: 'document-1.json' }],
      template: null,
    },
  }
}

const isOpen = (node: Connections['nodes'][number]): node is OpenConnectionNode => !('hidden' in node)

/** What the file says of each thing. */
class Said {
  constructor(
    private readonly of: Evidence,
    private readonly t: Translate,
    readonly day: (at: string | Date) => string,
    private readonly hasLines: boolean,
  ) {}

  /** The file names lines of code and does not have them. */
  leavesCodeOut(): boolean {
    return !this.hasLines && [...this.of.parts.flatMap((p) => p.sources), ...this.of.rest].some((s) => s.readable && s.kind === 'code' && s.code?.text)
  }

  /**
   * Where the code does something else today: what it does, and what was decided about it. Whoever reads only the first page has to know. Of a
   * decision that nothing of the code of today is known for, that the code was not put right yet.
   */
  unlike(): JSONContent[] {
    const today = this.of.parts.filter((p) => p.today.length > 0)
    const said = today.map(({ place, today: known }) => {
      const words = known.map((c) => codeTodayWords(c, this.t, this.day)).join(' ')
      return place === null || this.of.parts.length === 1 ? [text(words)] : [bold(numberOf(place)), text(`: ${words}`)]
    })
    return [...(this.of.parts.length === 1 || said.length === 0 ? [] : [paragraph(bold(this.t('specs.codeToday.title')))]), ...said.map((line) => paragraph(...line)), ...this.decidedWrong(this.of.parts.filter((p) => p.today.length === 0))]
  }
  private decidedWrong(of: readonly EvidencePart[]): JSONContent[] {
    const parts = of.filter(({ differences, points }) => differences.some((d) => d.decision?.answer === 'code_wrong' && d.settledAt === null) || points.some((p) => p.bug !== null && !p.bug.isDone))
    if (parts.length === 0) return []
    const places = parts.map(({ place }) => (place === null ? this.of.name : numberOf(place))).join(', ')
    return [paragraph(text(this.t(this.of.parts.length === 1 ? 'specs.connections.evidence.file.unlikeOnly' : 'specs.connections.evidence.file.unlike', { places })))]
  }

  /** Tests of some requirements say nothing of the others: which have none stands on the first page, not only in each part. That none has any is in the sentence before. */
  untested(): JSONContent[] {
    const { parts } = this.of
    const without = parts.filter(({ place, answer }) => place !== null && !answer.closed.includes('tests') && !answer.nodes.some((n) => n.kind === 'test') && !answer.groups.some((g) => g.kind === 'test' && g.count > 0))
    if (without.length === 0 || without.length === parts.length) return []
    return [paragraph(text(this.t('specs.connections.evidence.file.untested', { count: without.length, all: parts.length, places: without.map(({ place }) => numberOf(place!)).join(', ') })))]
  }

  part(part: EvidencePart): JSONContent[] {
    const { t } = this
    const { place, parent, answer } = part
    const name = place ? this.place(place) : this.of.name
    const missing: string[] = []
    const rows: (readonly [string, readonly Line[]])[] = [
      // in the table and not above it, so that a page never ends between a heading and what is said of it
      ...(place?.kind === 'criterion' ? this.row('specs.connections.evidence.file.row.says', [[bold(flat(place.text))]]) : []),
      ...(parent ? this.row('specs.connections.evidence.file.row.partOf', [[text(this.place(parent))]]) : []),
      [t('specs.connections.evidence.file.row.version'), [[text(this.version(this.of.page))], [text(t('specs.connections.evidence.file.changedOn', { day: this.day(this.of.page.updatedAt) }))]]],
      ...(part.agreed === null ? [] : [[t('specs.connections.evidence.file.row.agreed'), this.agreed(part, missing)] as const]),
      [t('specs.connections.evidence.file.row.source'), this.sources(part, missing)],
      ...this.row('specs.connections.evidence.file.row.decided', this.wasDecided(part, missing)),
      ...this.row('specs.connections.evidence.file.row.handbook', this.handbook(part, missing)),
      ...this.row('specs.connections.evidence.file.row.asked', this.asked(answer)),
      [t('specs.connections.evidence.file.row.design'), this.designs(answer)],
      [t('specs.connections.evidence.file.row.built'), this.built(part, missing)],
      [t('specs.connections.evidence.file.row.tests'), this.tests(part, missing)],
      ...this.row('specs.connections.evidence.file.row.contradicts', this.contradicts(answer, missing)),
    ]
    // nothing else of the table tells that an agent read it again and found that the code does something else
    for (const known of part.today) if (known.why === 'new_words') missing.push(codeTodayWords(known, t, this.day))
    for (const closed of answer.closed) missing.push(t('specs.connections.evidence.file.missing.closed', { part: partWord(closed, t) }))
    return [
      heading(1, name),
      table([t('specs.connections.evidence.file.what'), t('specs.connections.evidence.file.known')], [...rows, [t('specs.connections.evidence.file.row.missing'), missing.length === 0 ? [[text(t('specs.connections.evidence.file.missing.nothing'))]] : missing.map((m) => [text(m)])]]),
    ]
  }

  /** "Criterion 1.3", "Requirement 1: The basket survives sign-in". */
  private place(place: SourceAnchor): string {
    const [number, words] = [numberOf(place), flat(place.text)]
    if (place.kind === 'criterion') return this.t('specs.connections.evidence.file.criterion', { number })
    return words === '' ? this.t('specs.connections.evidence.file.requirement', { number }) : this.t('specs.connections.evidence.file.requirementNamed', { number, words })
  }

  private row(key: string, said: readonly Line[]): (readonly [string, readonly Line[]])[] {
    return said.length === 0 ? [] : [[this.t(key), said]]
  }

  /** "Requirements of Saved basket, revision 14". */
  private version(d: EvidenceDocument): string {
    return this.t('specs.connections.evidence.file.revision', { name: this.document(d), revision: d.revision })
  }
  private document(d: EvidenceDocument): string {
    const kind = d.spec && DOCUMENT_KEYS[d.kind]
    return kind ? this.t(kind, { name: d.spec!.title }) : d.title
  }

  private agreed(part: EvidencePart, missing: string[]): Line[] {
    const { t } = this
    const accepted = [...this.accepted(part), ...this.right(part)]
    const agreed = part.agreed ?? []
    if (agreed.length + accepted.length === 0) {
      missing.push(t('specs.connections.evidence.file.missing.agreed'))
      return [[text(t('specs.connections.evidence.file.nobodyAgreed'))]]
    }
    const all = [
      ...agreed.map((a) => {
        const who = a.revision === null ? t('specs.connections.evidence.file.agreedRule', { name: a.by, day: this.day(a.at) }) : t('specs.connections.evidence.file.agreed', { name: a.by, day: this.day(a.at), revision: a.revision })
        return { said: a.step === null ? who : t('specs.connections.evidence.file.inStep', { step: a.step, words: who }), isOld: a.isOld }
      }),
      ...accepted,
    ]
    if (all.every((a) => a.isOld)) missing.push(t('specs.connections.evidence.file.missing.agreedBefore'))
    return all.flatMap((a): Line[] => [[text(a.said)], ...(a.isOld ? [[text(t('specs.connections.evidence.file.agreedOld'))]] : [])])
  }

  /** Who put a decision into a rule of a feature: nobody is asked to approve such a page, and accepting a decision is agreeing to it. */
  private accepted({ sources, place }: EvidencePart): { said: string; isOld: boolean }[] {
    if (this.of.page.kind !== 'feature' || place === null) return []
    const now = flat(place.text)
    const said = sources.flatMap((s) => {
      const accepted = this.of.accepted.get(s.id)
      const words = flat(accepted?.words ?? '')
      if (!accepted || words === '') return []
      const [name, day] = [accepted.by, this.day(accepted.at)]
      const line = s.name === null ? this.t('specs.connections.evidence.file.accepted', { name, day }) : this.t('specs.connections.evidence.file.acceptedFrom', { name, day, source: s.name })
      // a suggestion holds a word of the rule, or the rule and more
      return [{ said: line, isOld: !now.includes(words) && !words.includes(now) }]
    })
    return said.filter((a, n) => said.findIndex((b) => b.said === a.said) === n)
  }

  /** Who decided that this text is right, where the code says something else: that is agreeing to it. */
  private right({ points, differences, sources, place }: EvidencePart): { said: string; isOld: boolean }[] {
    const said = (name: string, at: Date, isOld: boolean) => ({ said: this.t('specs.connections.evidence.file.agreedDecided', { name, day: this.day(at) }), isOld })
    const now = flat(place?.text ?? '')
    const all = [
      ...[...points, ...sources.flatMap((s) => (s.refId === null ? [] : (this.of.points.get(s.refId) ?? [])))].flatMap((p) => (p.verdict === null || p.words === null ? [] : [said(p.by, p.at, flat(p.words) !== now)])),
      ...differences.flatMap((d) => (d.decision === null || d.isRight === null ? [] : [said(d.decision.by, d.decision.at, d.isRight === 'before')])),
    ]
    return all.filter((a, n) => all.findIndex((b) => b.said === a.said && b.isOld === a.isOld) === n)
  }

  /** What was decided about it where the code or another page says something else, and what still waits. What a source names stands there. */
  private wasDecided({ points, differences }: EvidencePart, missing: string[]): Line[] {
    const { t } = this
    return [
      ...points.flatMap((p): Line[] => [[bold(`${openPointKey(p.number)} ${flat(p.title)}`)], ...this.point(p, missing)]),
      ...differences.flatMap((d): Line[] => {
        const names = d.others.map((o) => o.name).filter((name) => name !== null)
        const said = d.others.flatMap((o) => this.otherSide(o))
        if (d.decision === null) {
          missing.push(names.length > 0 ? t('specs.connections.evidence.file.missing.handbook', { name: names.join('”, “') }) : t('specs.connections.evidence.file.missing.undecided'))
          return [[bold(flat(d.question))], ...said, [text(t('specs.connections.evidence.file.decided.notYet'))]]
        }
        const { answer, right, by, at, reason } = d.decision
        if (d.settledAt === null && answer === 'code_wrong') missing.push(d.work ? t('specs.connections.evidence.file.missing.codeWrongUntil', { key: d.work.key }) : t('specs.connections.evidence.file.missing.codeWrong'))
        if (d.settledAt === null && right !== null) missing.push(t('specs.connections.evidence.file.missing.textWrong', { name: right.name ?? this.hidden('code') }))
        return [
          [bold(flat(d.question))],
          [text(t(DECIDED_KEYS[answer], { name: by, day: this.day(at) }))],
          ...(right === null ? [] : this.otherSide(right)),
          ...this.why(reason),
          ...(right === null ? said : []),
          ...this.work(d.work),
          ...(d.settledAt === null ? [] : [[text(t('specs.connections.evidence.file.decided.settled', { day: this.day(d.settledAt) }))]]),
        ]
      }),
    ]
  }

  /** "cobol/PRMDUE02.cbl:75, commit 8feb285b7c2e: more than 45 days late". */
  private otherSide({ name, url, commit, says, changed }: OtherSide): Line[] {
    if (name === null) return [[text(this.hidden('code'))]]
    const at = commit === null ? '' : `, ${this.t('specs.connections.evidence.file.commit', { commit: commit.slice(0, COMMIT_CHARS) })}`
    return [[link(name, url ?? undefined), text(`${at}${says === null || flat(says) === '' ? '' : `: ${flat(says)}`}`)], ...(changed === null ? [] : [this.changedBy(changed)])]
  }
  /** "Changed by Olivia Owner on 29 December 2026: “Remind earlier”, commit feb3bc0bed8b". */
  private changedBy({ by, at, with: what, url, words }: NonNullable<OtherSide['changed']>): Line {
    const day = at === null ? null : this.day(at)
    const who = by !== null && day !== null ? this.t('specs.connections.evidence.file.changed.byOn', { name: by, day }) : by !== null ? this.t('specs.connections.evidence.file.changed.by', { name: by }) : day !== null ? this.t('specs.connections.evidence.file.changed.on', { day }) : this.t('specs.connections.evidence.file.changed.with')
    const named = 'commit' in what ? this.t('specs.connections.evidence.file.commit', { commit: what.commit.slice(0, COMMIT_CHARS) }) : this.t('specs.connections.evidence.file.changed.pull', { number: what.pullRequest })
    return [text(`${who} ${words === null || flat(words) === '' ? '' : `${this.t('specs.connections.evidence.file.words', { words: flat(words) })}, `}`), link(named, url ?? undefined)]
  }
  private work(work: DecidedWork | null): Line[] {
    if (work === null) return []
    const key = (work.kind === 'bug' ? BUG_KEYS : ITEM_KEYS)[work.status]
    return [[bold(`${work.key} ${flat(work.title)}`), text(key ? `: ${this.t(key)}` : '')]]
  }

  /** Something about it was decided: at a point, where two places differ, or where an old handbook does. */
  private isDecided({ points, differences, sources, handbook }: EvidencePart): boolean {
    return points.length > 0 || differences.some((d) => d.decision !== null) || sources.some((s) => s.refId !== null && this.of.points.has(s.refId)) || (handbook?.differences.some(({ difference }) => difference.state === 'decided') ?? false)
  }
  private notDecided(name: string, isDecided: boolean): string {
    return this.t(isDecided ? 'specs.connections.evidence.file.missing.pointToo' : 'specs.connections.evidence.file.missing.point', { name })
  }

  private sources(part: EvidencePart, missing: string[]): Line[] {
    const { t } = this
    const { sources, answer, place } = part
    const isDecided = this.isDecided(part)
    // a question that somebody asked about the rule, and that its text does not name
    missing.push(...part.asked.map((p) => this.notDecided(`${openPointKey(p.number)} ${flat(p.title)}`, isDecided)))
    const of = this.ends(answer, 'decided_in')
    const words = new Map(of.flatMap(({ edge }) => (edge.words ?? []).map((w) => [w.passage, w] as const)))
    const said = sources.flatMap((s) => this.source(s, words.get(s.id), place !== null && s.anchor !== place.id, missing, isDecided))
    // what is connected in another way than by a source of the text: a decision, a page that names it
    const known = new Set(sources.flatMap((s) => [`source:${s.id}`, `knowledge:${s.fileId}`, `work_item:${s.refId}`]))
    const more = of.flatMap(({ node, edge }): Line[] => {
      if (known.has(node.ref)) return []
      if (!isOpen(node)) return sources.some((s) => !s.readable) ? [] : [[text(this.hidden(node.kind))]]
      return [[bold(this.titleOf(node))], ...(edge.quote ? [[text(t('specs.connections.evidence.file.words', { words: flat(edge.quote) }))]] : [])]
    })
    if (said.length + more.length > 0) return [...said, ...more]
    if (place === null || answer.closed.includes('sources')) return [[text(t('specs.connections.evidence.file.noneNamed'))]]
    missing.push(t('specs.connections.evidence.file.missing.source'))
    return [[text(t('specs.connections.evidence.file.noSource'))]]
  }

  /** `isOfWhole`: it is named for the whole requirement, or for another place of the page: that is said with it. `isDecided`: something else was decided about the place. */
  source(s: RequirementSource, words: NonNullable<ConnectionEdge['words']>[number] | undefined, isOfWhole: boolean, missing: string[] = [], isDecided = false): Line[] {
    const { t } = this
    const place = isOfWhole ? t('specs.connections.evidence.file.source.of', { place: s.anchor.startsWith('#') ? flat(s.anchorText) : writtenAnchorId(s.anchor).id }) : null
    if (!s.readable) return [[text([this.hidden('source'), place].filter(Boolean).join(', '))]]
    const name = s.name ?? (s.kind === 'statement' ? t('specs.connections.evidence.file.source.statement') : (s.url ?? sourceKindWord(s.kind, t)))
    const commit = s.code?.commit?.slice(0, COMMIT_CHARS)
    const where = [
      // its name has the lines, nobody reads them here; and it is what was found there, not what is built for it
      commit ? t('specs.connections.evidence.file.source.code', { commit }) : sourceWord(s, t),
      s.kind === 'open_point' && s.point ? t(POINT_KEYS[s.point.state]) : null,
      s.code?.earlier ? t('specs.connections.state.codeEarlier') : null,
      s.fileVersion === null ? null : t('specs.connections.evidence.file.source.version', { version: s.fileVersion }),
      words?.second === undefined ? (s.headingPath?.at(-1) ?? null) : null,
      s.kind === 'statement' || s.kind === 'comment' ? t('specs.connections.evidence.file.source.on', { day: this.day(s.createdAt) }) : null,
      this.of.held.has(s.id) ? t('specs.connections.evidence.file.source.held', { day: this.day(this.of.held.get(s.id)!) }) : null,
      this.of.added.has(s.id) ? t('specs.connections.evidence.file.source.added', { day: this.day(this.of.added.get(s.id)!) }) : null,
      place,
    ].filter((x): x is string => x !== null && x !== '')
    const quoted = flat(words?.quote ?? s.quote ?? '')
    const said = quoted === '' ? null : t('specs.connections.evidence.file.words', { words: quoted })
    const by = words?.second === undefined ? null : words.speaker ? t('specs.connections.evidence.file.source.saidBy', { name: words.speaker, time: clockOf(words.second) }) : t('specs.connections.evidence.file.source.said', { time: clockOf(words.second) })
    const doubts = this.doubts(s, name, isDecided)
    missing.push(...doubts)
    return [
      [s.url ? link(name, s.url) : bold(name), text(`: ${where.join(', ')}`)],
      ...(said === null ? (s.passageRemovedAt ? [[text(t('specs.docFiles.file.sources.removed', { date: this.day(s.passageRemovedAt) }))]] : []) : [[text(by === null ? said : `${by} ${said}`)]]),
      ...this.answered(s),
      ...this.linesOf(s.code?.text),
      ...(s.code?.state === 'changed' && s.code.now ? [[text(t('specs.connections.evidence.file.source.now')), text(' '), link(linesName(s.code.now), s.code.now.url ?? undefined), text(`: ${t('specs.connections.evidence.file.source.code', { commit: s.code.now.commit.slice(0, COMMIT_CHARS) })}`)], ...this.linesOf(s.code.now.text)] : []),
      ...this.decided(s, missing),
    ]
  }
  private linesOf(lines: string | null | undefined): Line[] {
    return this.hasLines && lines ? lines.replace(/(?<!\s)\s+$/, '').split('\n').map((line): Line => [code(line === '' ? ' ' : line)]) : []
  }
  /** What somebody else said right after it: a decision of a meeting is one when the others say so. */
  private answered(s: RequirementSource): Line[] {
    const next = this.of.answered.get(s.id)
    if (!next) return []
    const words = flat(next.words)
    return [[text(`${this.t('specs.connections.evidence.file.source.next', { name: next.speaker, time: clockOf(next.second) })} ${this.t('specs.connections.evidence.file.words', { words: words.length > ANSWER_CHARS ? `${words.slice(0, words.lastIndexOf(' ', ANSWER_CHARS) + 1 || ANSWER_CHARS).trimEnd()}…` : words })}`)]]
  }

  /** Who decided it at its open point, and why. */
  private decided(s: RequirementSource, missing: string[]): Line[] {
    const point = s.refId === null ? undefined : this.of.points.get(s.refId)
    return point ? this.point(point, missing) : []
  }
  private point(point: DecidedPoint, missing: string[]): Line[] {
    if (point.bug !== null && !point.bug.isDone) missing.push(this.t('specs.connections.evidence.file.missing.codeWrongUntil', { key: point.bug.key }))
    const key = point.verdict === 'keep' ? 'specs.connections.evidence.file.point.keep' : point.verdict === 'fix' ? 'specs.connections.evidence.file.point.fix' : 'specs.connections.evidence.file.point.decided'
    return [[text(this.t(key, { name: point.by, day: this.day(point.at) }))], ...this.why(point.reason), ...this.work(point.bug)]
  }
  private why(reason: string | null): Line[] {
    return reason === null || flat(reason) === '' ? [] : [[text(this.t('specs.connections.evidence.file.why', { reason: flat(reason) }))]]
  }

  /** What the old handbooks say of a rule, and who said which of the two is right. */
  private handbook({ handbook, sources }: EvidencePart, missing: string[]): Line[] {
    if (!handbook) return []
    const { t } = this
    // decided at an open point that is a source as well: its reason stands there
    const known = new Set(sources.flatMap((s) => (s.refId === null ? [] : [this.of.points.get(s.refId)?.reason ?? null])))
    const isHidden = [...handbook.same, ...handbook.differences.map((d) => d.difference.handbook)].some((side) => side?.hidden)
    return [
      ...handbook.same.flatMap((side) => this.oldSide(side, t('specs.connections.evidence.file.handbook.same'))),
      ...handbook.differences.flatMap(({ difference: d }): Line[] => {
        const name = d.handbook?.files[0]?.name
        if (d.state !== 'decided' && d.kind !== 'only_code') missing.push(name ? t('specs.connections.evidence.file.missing.handbook', { name }) : t('specs.connections.evidence.file.missing.handbookHidden'))
        if (d.handbook?.hidden) return []
        const said = d.handbook ? this.oldSide(d.handbook, t(HANDBOOK_KEYS[d.kind])) : [[text(t(HANDBOOK_KEYS[d.kind]))]]
        return [...said, ...(d.today.changed ? [[text(t('specs.connections.evidence.file.handbook.earlier'))]] : []), ...this.whoIsRight(d, known)]
      }),
      ...(isHidden ? [[text(this.hidden('source'))]] : []),
    ]
  }

  /** "Handbook 2009.pdf: another number or value, page 4", and its words. */
  private oldSide(side: OldSpecHandbookSide, what: string): Line[] {
    const file = side.files[0]
    if (side.hidden || !file) return []
    const { t } = this
    const where = [what, file.page === null ? (file.headingPath.at(-1) ?? null) : t('specs.connections.evidence.file.handbook.page', { page: file.page })].filter((x) => x !== null)
    const more = side.files.length - 1
    return [
      [bold(file.name), text(`: ${where.join(', ')}${more > 0 ? ` (${t('specs.connections.evidence.file.handbook.files', { count: more })})` : ''}`)],
      ...(side.quote === null || flat(side.quote) === '' ? [] : [[text(t('specs.connections.evidence.file.words', { words: flat(side.quote) }))]]),
    ]
  }

  private whoIsRight({ state, decision, point }: OldSpecDifference, known: ReadonlySet<string | null>): Line[] {
    const { t } = this
    if (decision && state !== 'open') {
      const [name, day] = [(decision.outcome === 'expert' ? decision.expert : decision.by)?.name ?? t('specs.comments.someone'), this.day(decision.at)]
      const said =
        decision.outcome === 'expert' ? t('specs.connections.evidence.file.handbook.asked', { name, day })
        : decision.outcome === 'code' ? t('specs.connections.evidence.file.handbook.codeRight', { name, day })
        : decision.bug ? t('specs.connections.evidence.file.handbook.handbookRightBug', { name, day, key: decision.bug.key })
        : t('specs.connections.evidence.file.handbook.handbookRight', { name, day })
      return [[text(said)], ...(known.has(decision.reason) ? [] : this.why(decision.reason))]
    }
    return state === 'decided' && point ? [[text(t('specs.connections.evidence.file.handbook.atPoint', { key: openPointKey(point.number) }))]] : []
  }

  private doubts(s: RequirementSource, name: string, isDecided: boolean): string[] {
    const { t } = this
    return [
      ...(s.change ? [t('specs.connections.evidence.file.missing.sourceChanged', { name, day: this.day(s.change.changedAt) })] : []),
      ...(s.withdrawn ? [t('specs.connections.evidence.file.missing.sourceWithdrawn', { name })] : []),
      ...(s.kind === 'open_point' && s.point && (s.point.state === 'open' || s.point.state === 'proposed') ? [this.notDecided(name, isDecided)] : []),
      ...(s.fileState === 'deleted' || s.fileState === 'not_in_project' ? [t('specs.connections.evidence.file.missing.sourceGone', { name })] : []),
    ]
  }

  private asked(answer: Connections): Line[] {
    return this.ends(answer, 'asked_by').map(({ node }): Line => {
      if (!isOpen(node)) return [text(this.hidden(node.kind))]
      const people = node.fact?.code === 'people' ? node.fact.count : 0
      return [bold(this.titleOf(node)), ...(people > 0 ? [text(`: ${this.t('specs.connections.evidence.file.people', { count: people })}`)] : [])]
    })
  }

  private designs(answer: Connections): Line[] {
    const { t } = this
    const found = this.ends(answer, 'designed_in').flatMap(({ node }): Line[] => {
      if (!isOpen(node)) return [[text(this.hidden(node.kind))]]
      const d = this.of.documents.get(idOf(node.ref))
      if (!d) return [[text(this.titleOf(node))]]
      return [[text(`${this.version(d)}${d.isApproved ? `, ${t('specs.connections.state.approved')}` : ''}`)], [text(t('specs.connections.evidence.file.changedOn', { day: this.day(d.updatedAt) }))]]
    })
    if (found.length > 0) return found
    const { design } = this.of
    if (!design) return [[text(t('specs.connections.evidence.file.noDesign'))]]
    return [[text(t('specs.connections.evidence.file.designOfFeature', { design: this.version(design) }))], [text(t('specs.connections.evidence.file.changedOn', { day: this.day(design.updatedAt) }))]]
  }

  private built({ answer, place, readText, stillSay, differences }: EvidencePart, missing: string[]): Line[] {
    const { t } = this
    const before = readText === null ? [] : [[text(t('specs.connections.evidence.file.codeRead', { words: flat(readText) }))]]
    const of = (kind: ConnectionKind) => answer.nodes.filter(isOpen).filter((n) => n.kind === kind && n.ref !== answer.of)
    const items = of('work_item').map((n): Line => {
      const isDone = n.state === 'done' || n.state === 'canceled'
      // the bug of a decision is named with it already
      if (!isDone && !differences.some((d) => d.settledAt === null && d.decision?.answer === 'code_wrong' && d.work?.key === n.key)) missing.push(t('specs.connections.evidence.file.missing.item', { key: n.key ?? n.title }))
      const status = n.fact?.code === 'status' ? n.fact.name : ITEM_KEYS[n.state ?? ''] ? t(ITEM_KEYS[n.state!]!) : ''
      return [bold(this.titleOf(n)), text(status === '' ? '' : `: ${status}`)]
    })
    const pulls = of('pull_request').flatMap((n): Line[] => {
      const number = (n.key ?? '').replace(/^[#!]/, '')
      const name = t('specs.connections.evidence.file.pull.name', { number, repository: n.place.repository ?? '' })
      if (n.state === 'open' || n.state === 'draft') missing.push(t('specs.connections.evidence.file.missing.pull', { number }))
      const commit = this.of.commits.get(n.ref)
      const facts = [n.state !== null && PULL_KEYS[n.state] ? t(PULL_KEYS[n.state]!) : null, commit ? t('specs.connections.evidence.file.commit', { commit: commit.slice(0, COMMIT_CHARS) }) : t('specs.connections.evidence.file.noCommit')].filter((x) => x !== null)
      return [[link(name, n.place.url), text(`${n.title === '' ? '' : ` “${flat(n.title)}”`}: ${facts.join(', ')}`)]]
    })
    const code = of('code').map((n): Line => {
      const at = n.fact?.code === 'lines' ? (n.fact.to === null || n.fact.to === n.fact.from ? t('specs.connections.fact.line', { from: n.fact.from }) : t('specs.connections.fact.lines', { from: n.fact.from, to: n.fact.to })) : n.fact?.code === 'places' ? t('specs.connections.fact.places', { count: n.fact.count }) : null
      const doubt = n.state === null ? undefined : CODE_DOUBTS[n.state]
      if (doubt) missing.push(t(n.state === 'earlier' && readText !== null ? 'specs.connections.evidence.file.missing.codeEarlierWords' : doubt.missing, { name: n.title }))
      const facts = [at, doubt ? t(doubt.fact) : null, n.place.commit ? t('specs.connections.evidence.file.commit', { commit: n.place.commit.slice(0, COMMIT_CHARS) }) : null].filter((x) => x !== null)
      return [link(n.place.path ?? n.title, n.place.url), text(facts.length === 0 ? '' : `: ${facts.join(', ')}`)]
    })
    const found = [...items, ...pulls, ...code, ...this.more(answer, ['work_item', 'pull_request', 'code']), ...(code.length > 0 ? before : [])]
    for (const { was, places } of stillSay) missing.push(t('specs.connections.evidence.file.missing.stillSay', { was, count: places.length, places: places.join(', ') }))
    if (found.length > 0) return found
    const isClosed = answer.closed.some((part) => part === 'work' || part === 'code')
    // the work is for the requirements of a spec; a rule of a feature is what is there already
    if (place !== null && this.of.page.spec !== null && !isClosed) missing.push(t('specs.connections.evidence.file.missing.built'))
    return [[text(t('specs.connections.evidence.file.notBuilt'))]]
  }

  private tests({ answer, place }: EvidencePart, missing: string[]): Line[] {
    const { t } = this
    const found = answer.nodes.filter(isOpen).flatMap((n): Line[] => {
      if (n.kind !== 'test' || n.ref === answer.of) return []
      const known = this.of.tests.get(idOf(n.ref))
      const last = known?.last ?? null
      const [name, key] = [this.titleOf(n), n.key ?? n.title]
      const draft: Line[] = known?.isDraft ? [[text(t('specs.connections.evidence.file.test.draft'))]] : []
      if (!last) {
        missing.push(t(known?.isDraft ? 'specs.connections.evidence.file.missing.draft' : 'specs.connections.evidence.file.missing.neverRun', { key }))
        return [[bold(name)], ...draft, [text(t('specs.connections.evidence.file.test.never', { version: known?.version ?? 1 }))]]
      }
      if (n.state === 'failed') missing.push(t('specs.connections.evidence.file.missing.failed', { key }))
      if (n.state === 'not_run') missing.push(t('specs.connections.evidence.file.missing.blocked', { key }))
      if (n.state === 'was_proved') missing.push(t('specs.connections.evidence.file.missing.runAgain', { key }))
      const words = { day: this.day(last.at), run: last.run, version: last.version }
      const by = last.by === null ? '' : ` ${t(last.isByAgent ? 'specs.connections.evidence.file.test.byAgent' : 'specs.connections.evidence.file.test.by', { name: last.by })}`
      return [[bold(name)], ...draft, [text(`${t(RESULT_KEYS[last.result], words)}${by}`)], ...(known!.version > last.version ? [[text(t('specs.connections.evidence.file.test.newer', { version: known!.version }))]] : [])]
    })
    const all = [...found, ...this.more(answer, ['test'])]
    if (all.length > 0) return all
    if (place !== null && !answer.closed.includes('tests')) missing.push(t('specs.connections.evidence.file.missing.test'))
    return [[text(t('specs.connections.evidence.file.noTest'))]]
  }

  private contradicts(answer: Connections, missing: string[]): Line[] {
    return this.ends(answer, 'contradicts').map(({ node }): Line => {
      const name = isOpen(node) ? this.titleOf(node) : this.hidden(node.kind)
      missing.push(this.t('specs.connections.evidence.file.missing.contradicts', { name }))
      return [text(name)]
    })
  }

  /** Of a kind with more things than an answer lists: how many are not named. */
  private more(answer: Connections, kinds: readonly ConnectionKind[]): Line[] {
    const left = answer.groups.filter((g) => kinds.includes(g.kind)).reduce((n, g) => n + g.count - g.shown, 0)
    return left > 0 ? [[text(this.t('specs.connections.evidence.file.more', { count: left }))]] : []
  }

  /** The things that a link of this meaning leads to, or (it has no direction) comes from. */
  private ends(answer: Connections, meaning: ConnectionMeaning): { node: Connections['nodes'][number]; edge: ConnectionEdge }[] {
    const seen = new Set<string>()
    return answer.edges.flatMap((edge) => {
      if (edge.meaning !== meaning) return []
      const ref = meaning === 'contradicts' && edge.to === answer.of ? edge.from : edge.to
      const node = answer.nodes.find((n) => n.ref === ref)
      if (!node || seen.has(ref)) return []
      seen.add(ref)
      return [{ node, edge }]
    })
  }

  private hidden(kind: ConnectionKind): string {
    return this.t(kind === 'source' || kind === 'knowledge' ? 'specs.connections.evidence.file.hiddenSource' : 'specs.connections.evidence.file.hiddenThing')
  }

  private titleOf(n: OpenConnectionNode): string {
    if ((n.kind === 'requirement' || n.kind === 'criterion') && n.key !== null) return `${n.place.page ?? ''} ${writtenAnchorId(n.key).id}`.trim()
    return n.key === null ? flat(n.title) : `${n.key} ${flat(n.title)}`.trim()
  }

  /** Everything of the file that has versions, each once: the page and the designs with the sum of their text, the files, the tests. */
  versions(): Line[] {
    const { t, of } = this
    const answers = [...new Set(of.parts.map((p) => p.answer))]
    const designs = new Set(answers.flatMap((a) => this.ends(a, 'designed_in').map(({ node }) => idOf(node.ref))))
    const documents = [of.page, ...[...of.documents.values()].filter((d) => designs.has(d.id) && d.id !== of.page.id)]
    const files = new Map([...of.parts.flatMap((p) => p.sources), ...of.rest].flatMap((s) => (s.readable && s.fileVersion !== null && s.name !== null ? [[`${s.fileId} ${s.fileVersion}`, s] as const] : [])))
    const tests = new Map(answers.flatMap((a) => a.nodes.filter(isOpen).filter((n) => n.kind === 'test' && of.tests.has(idOf(n.ref))).map((n) => [n.ref, n] as const)))
    return [
      ...documents.flatMap((d): Line[] => [[text(this.version(d))], [text(`${t('specs.connections.evidence.file.sum')} `), code(d.sha256)]]),
      ...[...files.values()].map((s): Line => [text(t('specs.connections.evidence.file.fileVersion', { name: s.name!, version: s.fileVersion! }))]),
      ...[...tests.values()].map((n): Line => [text(t('specs.connections.evidence.file.testVersion', { name: this.titleOf(n), version: of.tests.get(idOf(n.ref))!.version }))]),
    ]
  }
}
