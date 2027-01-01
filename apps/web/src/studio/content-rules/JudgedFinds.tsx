/** What the model of an area has judged in a text (GRD-4): the rule, how bad it is, its sentence with the words that weigh, and why. */
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioTriedJudged } from '@nexgile/platform-client'
import { effortWords, followsWord, withoutWords, wordsIn } from './judged-words'
import { SeverityMark } from './SeverityMark'
import { lawTitle, questionName } from './severity-words'

export function JudgedFinds({ judged }: { judged: StudioTriedJudged }) {
  const { t } = useTranslation()
  const { rules, without } = judged
  return (
    <div className="flex min-w-0 flex-col gap-3" data-judged-found={rules.length}>
      {without && <p className="text-label-sm font-medium" data-judged-without={without.why}>{withoutWords(t, without)}</p>}
      {rules.length === 0 && !without && <p className="text-label-sm">{t('studio.contentRules.judged.tried.none')}</p>}
      {rules.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3">
          {rules.map(({ name, question, sets, severity, then, sentence, words, why }, at) => {
            const [before, bold, after] = wordsIn(written(sentence), words && written(words))
            return (
              <li key={at} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border bg-sunken p-3.5 text-label-sm" data-judged-find={question ?? name}>
                <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <SeverityMark severity={severity} />
                  <span dir="auto" className="min-w-0 font-semibold wrap-anywhere">{question === null ? written(name) : questionName(question)}</span>
                  {sets.map((set) => <span key={set} className="rounded-full border border-border bg-raised px-2 py-0.5">{lawTitle(t, set)}</span>)}
                </div>
                <p dir="auto" className="wrap-anywhere">“{before}{bold && <strong className="font-semibold">{bold}</strong>}{after}”{why && <span className="text-secondary"> {written(why)}</span>}</p>
                <p className="text-secondary">{followsWord(t, then)}</p>
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-label-sm text-secondary tabular-nums" data-judged-effort="">{effortWords(t, judged)}</p>
    </div>
  )
}
