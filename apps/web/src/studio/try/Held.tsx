/** Whether each sentence of an answer rests on what the agent has read (SAF-5), in a step of a try and below an answer of a chat. */
import { useId } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { TrySentences } from '@nexgile/agent-spec/studio-link'
import { formatNumber } from '../../format'
import { Asked } from '../sentences/Asked'
import { Sentences, SentencesCount } from '../sentences/Sentences'
import { becameLines, groupsOfTry, isAboutAsks, isAboutWork, isGoodTry } from '../sentences/words'

const titleOf = (t: TFunction, sentences: TrySentences): string => t(isAboutAsks(sentences) ? 'studio.sentences.asked.title' : isAboutWork(sentences) ? 'studio.sentences.work.title' : 'studio.sentences.title')

function Lines({ sentences }: { sentences: TrySentences }) {
  const { t } = useTranslation()
  const { claims, more, asked = [] } = sentences
  const groups = claims > 0 ? groupsOfTry(t, sentences) : []
  return (
    <>
      {groups.map(({ field, pieces }) => (
        <div key={field} className="flex min-w-0 flex-col gap-1">
          {groups.length > 1 && field !== '' && <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{t('studio.sentences.field', { field })}</p>}
          <Sentences label={titleOf(t, sentences)} pieces={pieces} />
        </div>
      ))}
      {more > 0 && <p className="text-label-sm text-secondary" data-sentences-left={more}>{t('studio.sentences.left', { count: more, number: formatNumber(more) })}</p>}
      {asked.length > 0 && <Asked asked={asked} />}
      {becameLines(t, sentences).map((line) => <p key={line} className="text-label-sm text-secondary">{line}</p>)}
    </>
  )
}

export function Held({ sentences }: { sentences: TrySentences }) {
  const { t } = useTranslation()
  const id = useId()
  const { claims, held, became, asks } = sentences
  const found = isAboutAsks(sentences) ? { held: asks?.answered ?? 0, claims: asks?.asked ?? 0 } : { held, claims }
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5" data-try-sentences={became}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <p id={id} className="text-label-sm font-medium text-secondary">{titleOf(t, sentences)}</p>
        {found.claims > 0 && <SentencesCount {...found} isGood={isGoodTry(sentences)} />}
      </div>
      <Lines sentences={sentences} />
    </section>
  )
}
