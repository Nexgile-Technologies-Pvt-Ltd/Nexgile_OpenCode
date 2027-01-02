/**
 * The words of the email with a report of the use (SEE-4, #2197). It goes to people who may see the use of the area, so it says the numbers of the whole
 * at once; the lines are in its file. In the language that the settings name for this report.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { areaInWords, firstWords } from '../for-tests/index.ts'
import { lastWords } from '../people/mail/reply.ts'
import type { UseSums } from '../store/index.ts'
import type { CsvLanguage } from './csv.ts'
import type { PlannedReport } from './planned.ts'

export interface LetterAbout {
  language: CsvLanguage
  /** Of the area. */
  area: string
  /** It is there for tests. */
  isForTests?: boolean
  /** What the settings call the report. Null: nothing. */
  title: string | null
  what: Pick<PlannedReport['what'], 'by' | 'then'>
  each: PlannedReport['each']
  at: string
  days: { from: string; to: string }
  beside: { from: string; to: string } | null
  total: UseSums
  /** `too_large`: no mailbox takes it. */
  file: 'xlsx' | 'csv' | 'too_large'
  /** The report on the page. */
  link: string
  /** Somebody has pressed "Send it to me now". */
  isTest: boolean
  /** Who reads an answer to it. Null: nobody. */
  replyTo: string | null
}

type By = PlannedReport['what']['by']
const BY: Record<CsvLanguage, Record<By, string>> = {
  en: { agent: 'agent', workflow: 'workflow', package: 'package', release: 'release', model: 'model', person: 'person', cost_centre: 'cost centre', choice: 'choice of a connection', day: 'day', week: 'week', month: 'month' },
  de: { agent: 'Agent', workflow: 'Workflow', package: 'Paket', release: 'Release', model: 'Modell', person: 'Person', cost_centre: 'Kostenstelle', choice: 'Auswahl einer Verbindung', day: 'Tag', week: 'Woche', month: 'Monat' },
}
const LOCALE: Record<CsvLanguage, string> = { en: 'en-GB', de: 'de-DE' }

/** What a report is called that has no name of its own. */
export function nameOfReport({ by, then }: LetterAbout['what'], language: CsvLanguage): string {
  const words = BY[language]
  return language === 'de' ? `Nutzung nach ${words[by]}${then ? ` und ${words[then]}` : ''}` : `Use by ${words[by]}${then ? ` and ${words[then]}` : ''}`
}

/** "21 to 27 December 2026" as each language says it. */
export function daysInWords({ from, to }: { from: string; to: string }, language: CsvLanguage): string {
  const format = new Intl.DateTimeFormat(LOCALE[language], { dateStyle: 'long', timeZone: 'UTC' })
  const [first, last] = [new Date(`${from}T00:00:00Z`), new Date(`${to}T00:00:00Z`)]
  return from === to ? format.format(first) : language === 'de' ? `${format.format(first)} bis ${format.format(last)}` : `${format.format(first)} to ${format.format(last)}`
}

const WORDS = {
  en: {
    runs: 'Runs', talks: 'Conversations', people: 'People', cost: 'Cost', failed: 'Failed', saved: 'Time saved', hours: 'hours',
    intro: (area: string, days: string) => `This is the report of the use of the area ${area}, ${days}.`,
    beside: (days: string) => `In brackets: against ${days}.`,
    xlsx: 'Every line of it is in the file for Excel.',
    csv: 'Every line of it is in the file with commas (CSV).',
    too_large: 'Its file is too large for an email. Save it on the page.',
    page: 'The same report on the page:',
    monday: (at: string) => `It comes by itself, each Monday at ${at}.`,
    month: (at: string) => `It comes by itself, on the first of each month at ${at}.`,
    why: 'You get it because an administrator of the area has chosen you, and because you may see its use. An administrator changes that on the same page.',
    test: 'You have asked for this one yourself, to see how it looks. Nobody else has got it.',
  },
  de: {
    runs: 'Läufe', talks: 'Gespräche', people: 'Personen', cost: 'Kosten', failed: 'Fehlgeschlagen', saved: 'Gesparte Zeit', hours: 'Stunden',
    intro: (area: string, days: string) => `Das ist der Bericht über die Nutzung des Bereichs ${area}, ${days}.`,
    beside: (days: string) => `In Klammern: gegenüber ${days}.`,
    xlsx: 'Jede Zeile davon steht in der Datei für Excel.',
    csv: 'Jede Zeile davon steht in der CSV-Datei.',
    too_large: 'Die Datei ist zu groß für eine E-Mail. Speichern Sie sie auf der Seite.',
    page: 'Derselbe Bericht auf der Seite:',
    monday: (at: string) => `Er kommt von selbst, jeden Montag um ${at} Uhr.`,
    month: (at: string) => `Er kommt von selbst, am Ersten jedes Monats um ${at} Uhr.`,
    why: 'Sie bekommen ihn, weil eine Person mit der Rolle Administrator Sie ausgewählt hat und weil Sie die Nutzung des Bereichs sehen dürfen. Auf derselben Seite lässt sich das ändern.',
    test: 'Diesen haben Sie selbst angefordert, um zu sehen, wie er aussieht. Niemand sonst hat ihn bekommen.',
  },
} as const

/** No line of an email ends in the middle of a name that somebody typed. */
const oneLine = (text: string): string => text.replaceAll(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim()

export function letterOf(about: LetterAbout): { subject: string; text: string } {
  const { language, title, what, each, at, days, beside, total, file, link, isTest } = about
  const words = WORDS[language]
  const locale = LOCALE[language]
  const number = (value: number, most = 0): string => new Intl.NumberFormat(locale, { maximumFractionDigits: most }).format(value)
  const percent = (value: number): string => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value)
  const change = (now: number | null, then: number | null | undefined): string => {
    if (!beside || now === null || !then) return ''
    return ` (${new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0, signDisplay: 'exceptZero' }).format(now / then - 1)})`
  }
  const { runs, people, costUsd, ofRuns, before } = total
  const lines: Array<[string, string] | null> = [
    runs === null ? null : [words.runs, `${number(runs)}${change(runs, before?.runs)}`],
    ofRuns === null || ofRuns.talks === 0 ? null : [words.talks, number(ofRuns.talks)],
    people === null ? null : [words.people, number(people)],
    [words.cost, `${new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', currencyDisplay: 'code' }).format(Number(costUsd))}${change(Number(costUsd), before && Number(before.costUsd))}`],
    ofRuns === null || ofRuns.all === 0 ? null : [words.failed, percent(ofRuns.failed / ofRuns.all)],
    ofRuns?.savedMinutes ? [words.saved, `${number(ofRuns.savedMinutes / 60, 1)} ${words.hours}`] : null,
  ]
  const name = oneLine(title ?? nameOfReport(what, language))
  const inWords = daysInWords(days, language)
  const text = [
    words.intro(areaInWords(oneLine(about.area), about.isForTests, language), inWords),
    [...lines.flatMap((line) => (line === null ? [] : [`${line[0]}: ${line[1]}`])), ...(beside ? [words.beside(daysInWords(beside, language))] : [])].join('\n'),
    words[file],
    `${words.page}\n${link}`,
    isTest ? words.test : `${words[each](at)} ${words.why}`,
    lastWords(about.replyTo, language),
  ].join('\n\n')
  return { subject: startOf(firstWords(about.isForTests, `${name}: ${inWords}`), 250), text: `${text}
` }
}
