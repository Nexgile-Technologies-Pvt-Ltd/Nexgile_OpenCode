/**
 * What the agent did in the tests (STU-8), so that whoever asks for a release and whoever approves it see cases and not only numbers: the case,
 * what had to come out, and that it did. Only for a report in which every case passed every time; what did not pass stands in the report.
 */
import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Check } from 'lucide-react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { saidInTest } from '@nexgile/agent-spec/schema'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioTestReport } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import './release.css'

const SHOWN = 3
/** Sentences about one case: more is not read. */
const SENTENCES = 3
type Test = PackageModel['tests'][string]
const STATES = { waiting: 'studio.releases.cases.state.waiting', failed: 'studio.releases.cases.state.failed', overdue: 'studio.releases.cases.state.overdue' } as const

/** What has to come out, in words. Null: the test only has expressions, which say nothing to somebody who does not write them. */
function expectedWords(t: TFunction, model: PackageModel, { talk, expect: { result, state, actions = [], judge = [] } }: Test): string | null {
  const answers = saidInTest({ talk }).flatMap(({ answer }) => (answer ? [answer] : []))
  const [has, sources, asked] = [answers.flatMap(({ has: words = [] }) => words), [...new Set(answers.flatMap(({ sources: of = [] }) => of))], [...answers.flatMap(({ judge: of = [] }) => of), ...judge]]
  const ofEnd = result !== undefined ? [t('studio.releases.cases.result', { result: written(result) })] : state !== undefined && state !== 'done' ? [t(STATES[state])] : []
  const said = [
    // Of a conversation, what the person reads comes first (#2087): what did not happen says little about it
    ...has.slice(0, 2).map((words) => t('studio.releases.cases.answerSays', { words: written(words) })),
    ...sources.slice(0, 1).map((source) => {
      const read = source.slice('read:'.length)
      return t('studio.releases.cases.answerSource', { read: written((Object.hasOwn(model.reads, read) && model.reads[read]!.title) || read) })
    }),
    ...asked.slice(0, 1).map((question) => t('studio.releases.cases.judged', { question: written(question) })),
    ...ofEnd,
    ...actions.toSorted((one, other) => Number(one.times === 0) - Number(other.times === 0)).slice(0, 2).map(({ action, times }) => {
      const title = written((Object.hasOwn(model.actions, action) && model.actions[action]!.title) || action)
      return times === 0 ? t('studio.releases.cases.not', { action: title }) : times === 1 ? t('studio.releases.cases.once', { action: title }) : t('studio.releases.cases.often', { action: title, number: formatNumber(times) })
    }),
  ].slice(0, SENTENCES)
  // whoever signs reads this: what the test wants besides is said too, and stands in the test
  const more = has.length + sources.length + asked.length + ofEnd.length + actions.length - said.length
  return said.length === 0 ? null : [...said, ...(more > 0 ? [t('studio.releases.cases.more', { count: more, number: formatNumber(more) })] : [])].join(' ')
}

/** The cases that a person reads best come first: whole pieces of work before single rules, and those by hand before those that a program made. */
export function casesOf(t: TFunction, model: PackageModel): { id: string; title: string; expected: string }[] {
  const rank = ({ workflow, made_from: madeFrom }: Test) => (workflow === undefined ? 2 : 0) + (madeFrom === undefined ? 0 : 1)
  return Object.entries(model.tests).toSorted(([one, a], [other, b]) => rank(a) - rank(b) || (one < other ? -1 : 1)).flatMap(([id, test]) => {
    const expected = expectedWords(t, model, test)
    return expected === null ? [] : [{ id, title: written(test.title), expected }]
  })
}

export function Cases({ report, model, testsHref }: { report: StudioTestReport | null; model: PackageModel; testsHref: string }) {
  const { t } = useTranslation()
  const id = useId()
  const cases = useMemo(() => casesOf(t, model), [t, model])
  if (report === null || report.reasons.length > 0 || report.notPassed.length > 0 || cases.length === 0) return null
  const { counts } = report
  const shown = cases.slice(0, SHOWN)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1" data-release-part="cases">
      <h3 id={id} className="text-title font-semibold">{t('studio.releases.cases.title')}</h3>
      <p className="text-secondary">{t('studio.releases.cases.about', { count: counts.cases, number: formatNumber(counts.cases), runs: formatNumber(counts.runs) })}{' '}{counts.cases > shown.length && <ShellLink href={testsHref} className={LINK}>{t('studio.releases.cases.all')}</ShellLink>}</p>
      <table className="release-cases">
        <thead><tr><th scope="col">{t('studio.releases.cases.case')}</th><th scope="col">{t('studio.releases.cases.expected')}</th><th scope="col">{t('studio.releases.cases.agent')}</th></tr></thead>
        <tbody>
          {shown.map(({ id: key, title, expected }) => (
            <tr key={key} data-release-case={key}>
              <th scope="row" dir="auto">{title}</th>
              <td dir="auto" data-label={t('studio.releases.cases.expected')}>{expected}</td>
              <td><Check aria-hidden="true" className="size-4 shrink-0" strokeWidth={2.5} />{t('studio.releases.cases.same')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
