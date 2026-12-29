/**
 * OLD-7: what every file says of itself before its first rule, and the words of its columns and states, once for pages, Excel and PDF
 * (docs/specs/publish-old-system.md). From en.json, as the words of any made file (`doc-files/words.ts`). Pure.
 */
import { codeTodayWords, openPointKey } from '@nexgile/platform-client'
import { figurePercents } from '@nexgile/spec-model/rule-samples'
import { DETECT_MAX_CHARS } from '@nexgile/spec-model/text-language'
import { languageTag, sourceKindWord, type Translate } from '../doc-files/words.ts'
import type { DataDifference, DataRule, DataSample, OldSystemData } from './form.ts'

const NUMBER = new Intl.NumberFormat('en')
export const number = (n: number): string => NUMBER.format(n)
export const minute = (at: string): string => `${at.slice(0, 16).replace('T', ' ')} UTC`
const SHORT = 12
export const shortCommit = (commit: string): string => commit.slice(0, SHORT)

export interface HeadLine {
  label: string
  text: string
}

/** The time of everything in a zip: the oldest that one can hold, so that the same content gives the same bytes, in every time zone. */
export const STILL = new Date(1980, 0, 1)

/** The language that most of the rules are written in, for hyphens and for who listens to a page. */
export function languageOf(data: Pick<OldSystemData, 'rules'>): string {
  let sample = ''
  for (const r of data.rules) if ((sample += `${r.text}\n`).length >= DETECT_MAX_CHARS) break
  return languageTag(sample)
}

/** A label before its text: a question has its own sign. */
export const labelled = (label: string): string => (label.endsWith('?') ? `${label} ` : `${label}: `)

/** Whether the rule is not to be read as what the code does today. */
export const isOther = (r: Pick<DataRule, 'codeToday'> | undefined): boolean => r?.codeToday.some((c) => c.right === null) ?? false

const STATES = ['confirmed', 'read', 'concluded', 'observed', 'without_evidence'] as const

export class Words {
  constructor(readonly t: Translate) {}

  state = (state: DataRule['state']): string =>
    ({
      confirmed: this.t('specs.oldSystemFiles.file.state.confirmed'),
      read: this.t('specs.oldSystemFiles.file.state.read'),
      concluded: this.t('specs.oldSystemFiles.file.state.concluded'),
      observed: this.t('specs.oldSystemFiles.file.state.observed'),
      without_evidence: this.t('specs.oldSystemFiles.file.state.without_evidence'),
    })[state]
  /**
   * The state of a rule; of one that was reworded since its code was read, or rests on something else than code or a screen, it says that, and not
   * that nothing is there. One that is not what the code does today was read in the code of an earlier time.
   */
  stateOf = (r: Pick<DataRule, 'state' | 'sources' | 'codeRead' | 'codeToday'>): string =>
    r.state === 'read' && isOther(r) ? this.t('specs.oldSystemFiles.file.state.readEarlier') : r.state !== 'without_evidence' ? this.state(r.state) : r.codeRead ? this.t('specs.oldSystemFiles.file.state.reworded') : r.sources.length > 0 ? this.t('specs.oldSystemFiles.file.state.withoutCode') : this.state(r.state)
  /** What the rule of a difference says by now, when it was reworded after the comparison. */
  since = (d: Pick<DataDifference, 'today'>, rule: Pick<DataRule, 'text'> | undefined): string =>
    !d.today.changed ? '' : rule ? this.t('specs.oldSystemFiles.file.rewordedTo', { text: rule.text }) : this.t('specs.oldSystemFiles.file.reworded')
  /** "Knowledge file: 2, Statement: 1" */
  sources = (r: Pick<DataRule, 'sources'>): string => r.sources.map((s) => `${sourceKindWord(s.kind, this.t)}: ${number(s.count)}`).join(', ')
  kind = (kind: DataRule['kind']): string =>
    kind === null ? '' : { business: this.t('specs.codeSort.kind.business'), mixed: this.t('specs.codeSort.kind.mixed'), technical: this.t('specs.codeSort.kind.technical') }[kind]
  checked = ({ checked, newWords }: Pick<DataRule, 'checked' | 'newWords'>): string =>
    checked === null
      ? ''
      : newWords
        ? this.t('specs.oldSystemFiles.file.checked.newWords')
        : {
            agrees: this.t('specs.oldSystemFiles.file.checked.agrees'),
            decided: this.t('specs.oldSystemFiles.file.checked.decided'),
            waits: this.t('specs.oldSystemFiles.file.checked.waits'),
            hidden: this.t('specs.oldSystemFiles.file.checked.hidden'),
            not_checked: this.t('specs.oldSystemFiles.file.checked.not_checked'),
          }[checked]
  /** Why the rule is not to be read as what the code does today, each reason in its own sentences. */
  codeToday = (r: Pick<DataRule, 'codeToday'>): string[] => r.codeToday.map(({ projectDifferences: differences, ...c }) => codeTodayWords({ ...c, differences }, this.t, minute))
  /** What somebody said of a rule that is not right as it stands. */
  otherwise = ({ right, codeWrong }: DataRule['otherwise'][number]): string =>
    [
      codeWrong ? this.t('specs.oldSystemFiles.file.otherwise.codeWrong') : this.t('specs.oldSystemFiles.file.otherwise.wrong'),
      ...(right === null ? [] : [this.t('specs.oldSystemFiles.file.otherwise.right', { right })]),
    ].join(' ')
  difference = (kind: DataDifference['kind']): string =>
    ({
      value: this.t('specs.oldSpecs.difference.kind.value'),
      condition: this.t('specs.oldSpecs.difference.kind.condition'),
      period: this.t('specs.oldSpecs.difference.kind.period'),
      only_code: this.t('specs.oldSpecs.difference.kind.onlyCode'),
      only_handbook: this.t('specs.oldSpecs.difference.kind.onlyHandbook'),
    })[kind]
  /**
   * What a person decided between the rule and the old handbook, or where it stands. "The code is right" alone would stand below a note that the code is
   * wrong, when the two were decided about different things (the fee, and the day): the words name the handbook and the rule.
   */
  decision = (d: Pick<DataDifference, 'state' | 'decision'> & { openPoint?: number | null }): string =>
    d.decision && d.state === 'decided' && d.decision.outcome !== 'expert'
      ? { code: this.t('specs.oldSystemFiles.file.decided.code'), handbook: this.t('specs.oldSystemFiles.file.decided.handbook') }[d.decision.outcome]
      : d.state === 'decided' && d.openPoint
      ? this.t('specs.oldSystemFiles.file.decided.openPoint', { point: openPointKey(d.openPoint) })
      : { open: this.t('specs.oldSpecs.difference.state.open'), asked: this.t('specs.oldSpecs.difference.state.asked'), decided: this.t('specs.oldSpecs.difference.state.decided') }[d.state]
  answer = (answer: DataSample['grades'][number]['answers'][number]['answer']): string =>
    ({
      right: this.t('specs.ruleSamples.graded.right'),
      nearly: this.t('specs.ruleSamples.graded.nearly'),
      wrong: this.t('specs.ruleSamples.graded.wrong'),
      handbook: this.t('specs.ruleSamples.graded.handbook'),
      unknown: this.t('specs.ruleSamples.graded.unknown'),
    })[answer]
  now = (now: DataSample['grades'][number]['now']): string =>
    ({
      same: this.t('specs.oldSystemFiles.file.now.same'),
      words: this.t('specs.oldSystemFiles.file.now.words'),
      code: this.t('specs.oldSystemFiles.file.now.code'),
      gone: this.t('specs.oldSystemFiles.file.now.gone'),
    })[now]
  yes = (is: boolean): string => (is ? this.t('specs.oldSystemFiles.file.yes') : this.t('specs.oldSystemFiles.file.no'))
  place = (l: Pick<DataRule['code'][number], 'path' | 'from' | 'to'>): string => `${l.path}:${l.from}${l.to === l.from ? '' : `-${l.to}`}`
  passage = (h: { file: string; heading: readonly string[]; page: number | null }): string =>
    [h.file, ...h.heading, ...(h.page === null ? [] : [this.t('specs.oldSystemFiles.file.page', { page: h.page })])].join(', ')
  handbook = (r: Pick<DataRule, 'handbook' | 'handbookLeftOut'>): string => (r.handbook ? this.passage(r.handbook) : r.handbookLeftOut ? this.t('specs.oldSystemFiles.file.leftOut') : '')
}

const percent = (n: number) => `${n}%`

/** How sure one can be, never one number alone. */
function sureText(t: Translate, sample: DataSample | null): string {
  if (!sample?.figure) return t('specs.oldSystemFiles.file.head.sureNone')
  const { share, from, to } = figurePercents(sample.figure)
  return sample.figure.to - sample.figure.from < 1e-9
    ? t('specs.oldSystemFiles.file.head.sureCertain', { share: percent(share) })
    : t('specs.oldSystemFiles.file.head.sureRange', { share: percent(share), from: percent(from), to: percent(to) })
}

/** From how many rules, and how, so that somebody who doubts it can draw them again. */
function drawnText(t: Translate, { figure, population, drawnAt, graded, goal, seed }: DataSample): string {
  const about = { population: number(population), day: drawnAt.slice(0, 10), graded: number(graded), seed }
  if (!figure) return t('specs.oldSystemFiles.file.head.drawnFew', about)
  if (figure.to - figure.from < 1e-9) return t('specs.oldSystemFiles.file.head.drawnAll', about)
  return t('specs.oldSystemFiles.file.head.drawnText', { ...about, goal: percent(Math.round(goal.share * 1000) / 10), within: Math.round(goal.within * 1000) / 10 })
}

/** Commits of one repository that are named; the others are in the list of evidence. */
const COMMITS = 3
/** Areas that are named in one line. */
const AREAS = 5

/** The lines that each file begins with: from when and what it is, what is in it, how sure, from which code, and its number. */
export function headLines(data: OldSystemData, t: Translate): HeadLine[] {
  const { counts, sample, choice } = data
  const w = new Words(t)
  const line = (label: string, text: string): HeadLine => ({ label, text })
  const what = { all: t('specs.oldSystemFiles.file.choice.all'), confirmed: t('specs.oldSystemFiles.file.choice.confirmed'), differs: t('specs.oldSystemFiles.file.choice.differs') }[choice.rules]
  const names = data.areas.slice(0, AREAS).map((a) => a.title)
  const where = choice.areas === null ? '' : `, ${t('specs.oldSystemFiles.file.choice.areas', { count: choice.areas.length, number: number(choice.areas.length), names: `${names.join(', ')}${data.areas.length > AREAS ? ', …' : ''}` })}`
  const refuted = data.rules.filter((r) => r.otherwise.length > 0).length
  const newWords = data.rules.filter((r) => r.newWords).length
  const other = data.rules.filter((r) => r.codeToday.length > 0).length
  // counted by what each rule says of itself, so that one that was reworded is not among those without evidence
  const others = [...Map.groupBy(data.rules.filter((r) => r.state !== 'confirmed'), w.stateOf)]
    .toSorted(([a, x], [b, y]) => STATES.indexOf(x[0]!.state) - STATES.indexOf(y[0]!.state) || (a < b ? -1 : 1))
    .map(([state, rules]) => `${state}: ${number(rules.length)}`)
  return [
    line(t('specs.oldSystemFiles.file.head.system'), t('specs.oldSystemFiles.file.head.systemOf', { system: data.system.name, project: data.system.project })),
    line(t('specs.oldSystemFiles.file.head.made'), minute(data.madeAt)),
    line(t('specs.oldSystemFiles.file.head.choice'), `${what}${where}`),
    line(t('specs.oldSystemFiles.file.head.rules'), counts.rules === counts.all ? t('specs.oldSystemFiles.file.head.rulesAll', { count: counts.all, all: number(counts.all) }) : t('specs.oldSystemFiles.file.head.rulesOf', { number: number(counts.rules), all: number(counts.all) })),
    line(t('specs.oldSystemFiles.file.head.confirmed'), t('specs.oldSystemFiles.file.head.confirmedOf', { number: number(counts.states.confirmed), all: number(counts.rules) })),
    ...(others.length === 0 ? [] : [line(t('specs.oldSystemFiles.file.head.states'), others.join(', '))]),
    ...(other === 0 ? [] : [line(t('specs.oldSystemFiles.file.head.codeToday'), t('specs.oldSystemFiles.file.head.codeTodayOf', { count: other, number: number(other), project: data.system.project }))]),
    ...(refuted === 0 ? [] : [line(t('specs.oldSystemFiles.file.head.otherwise'), number(refuted))]),
    ...(newWords === 0 ? [] : [line(t('specs.oldSystemFiles.file.head.newWords'), t('specs.oldSystemFiles.file.head.newWordsText', { count: newWords, number: number(newWords) }))]),
    line(t('specs.oldSystemFiles.file.head.sure'), sureText(t, sample)),
    ...(sample
      ? [
          line(t('specs.oldSystemFiles.file.head.drawn'), drawnText(t, sample)),
        ]
      : []),
    line(t('specs.oldSystemFiles.file.head.differences'), number(counts.differences)),
    ...(counts.leftOut === 0 ? [] : [line(t('specs.oldSystemFiles.file.head.leftOut'), t('specs.oldSystemFiles.file.head.leftOutText', { count: counts.leftOut, number: number(counts.leftOut) }))]),
    line(
      t('specs.oldSystemFiles.file.head.code'),
      data.repositories.length === 0
        ? t('specs.oldSystemFiles.file.head.codeNone')
        : data.repositories
            .flatMap((r) => (r.commits.length === 0 ? [r.name] : r.commits.slice(0, COMMITS).map((c) => t('specs.oldSystemFiles.file.head.codeAt', { repository: r.name, commit: shortCommit(c.commit), count: c.places, number: number(c.places) }))))
            .join(', '),
    ),
    line(t('specs.oldSystemFiles.file.head.versions'), t('specs.oldSystemFiles.file.head.versionsText')),
    ...(data.people === 'named' ? [] : [line(t('specs.oldSystemFiles.file.head.people'), t('specs.oldSystemFiles.file.head.peopleText'))]),
    line(t('specs.oldSystemFiles.file.head.check'), t('specs.oldSystemFiles.file.head.checkText', { check: data.check })),
  ]
}

/** A name as a part of a file's name: "Prämien & Straße" is "pramien-strasse"; empty when it has no Latin letter and no number. */
export const slugOf = (name: string): string =>
  name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replaceAll('ß', 'ss').replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '')

export const titleOf = (data: OldSystemData, t: Translate): string => t('specs.oldSystemFiles.file.title', { system: data.system.name })
/** The name of a rule in a text: its id, else the beginning of its words. */
export const ruleName = (r: Pick<DataRule, 'ref' | 'text'>): string => r.ref ?? (r.text.length <= 60 ? r.text : `${r.text.slice(0, 59)}…`)
