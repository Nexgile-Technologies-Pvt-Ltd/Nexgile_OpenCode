/** What becomes of everything else when somebody joins, splits or takes out (GRF-2): one line for each entry, and a choice where there is one. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Choice, Choices, Effect } from '@nexgile/agent-ontology/edit'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { useScrollStop } from '../../../specs/components/scroll-stop'
import { INPUT, TEXT_BUTTON } from '../../../studio/ontology/questions/form-parts'
import { KIND_ICON } from '../words'

export interface EffectsProps {
  effects: readonly Effect[]
  /** What the two are called between which an entry can choose: the one that is there already, and the new or other one. */
  names: { stays: string; follows: string }
  /** `join`: what stays names one of the two objects as before. */
  of: 'join' | 'split' | 'out'
  onChoose(choices: Choices): void
  choices: Choices
}
const FIRST: Readonly<Record<Effect['becomes'], number>> = { out: 0, changes: 1, unused: 2, follows: 3, same: 4 }

export function Effects({ effects, names, of, choices, onChoose }: EffectsProps) {
  const { t } = useTranslation()
  const heading = useId()
  const [isAll, setIsAll] = useState(false)
  const list = useScrollStop<HTMLUListElement>()
  if (effects.length === 0) return <p className="text-label-sm text-secondary" data-effects={0}>{t('companyMap.graph.edit.effect.none')}</p>
  const sorted = effects.toSorted((one, other) => FIRST[one.becomes] - FIRST[other.becomes])
  // what stays as it is and has nothing to choose is only counted
  const quiet = sorted.filter(({ becomes, choices: ways }) => becomes === 'same' && ways.length === 1)
  const shown = isAll ? sorted : sorted.filter((one) => !quiet.includes(one))
  const wordOf = (choice: Choice): string => t(`companyMap.graph.edit.choice.${choice === 'stays' && of === 'join' ? 'object' : choice}`, { stays: names.stays, follows: names.follows })
  const said = ({ becomes, why, choice }: Effect): string => {
    if (becomes === 'same') return choice === 'keeps' ? t('companyMap.graph.edit.effect.keeps') : t('companyMap.graph.edit.effect.same')
    const first = t(`companyMap.graph.edit.effect.${becomes}`, { follows: names.follows })
    return why ? `${first} ${t(`companyMap.graph.edit.why.${why}`, { follows: names.follows })}` : first
  }
  return (
    <section aria-labelledby={heading} className="flex min-w-0 flex-col gap-2" data-effects={effects.length}>
      <h3 id={heading} className="text-label-sm font-semibold">{t('companyMap.graph.edit.effect.title')}</h3>
      <ul ref={list} role="list" aria-labelledby={heading} className="flex max-h-72 min-w-0 flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {shown.map((effect) => {
          const { key, kind, title, becomes, choice, choices: ways } = effect
          const Icon = kind === 'match' ? null : KIND_ICON[kind]
          return (
            <li key={key} className="flex min-w-0 flex-wrap items-start gap-x-3 gap-y-2 px-3 py-2 text-label-sm" data-effect={key} data-becomes={becomes}>
              <span className="grid size-5 shrink-0 place-items-center text-secondary">{Icon && <Icon aria-hidden="true" className="size-4" />}</span>
              <div className="min-w-40 flex-1">
                <p dir="auto" className="font-medium wrap-anywhere">{written(title)}</p>
                <p className={`wrap-anywhere ${becomes === 'out' || becomes === 'changes' ? 'text-destructive' : 'text-secondary'}`}>{said(effect)}</p>
              </div>
              {ways.length > 1 && (
                <select aria-label={t('companyMap.graph.edit.effect.choose', { title: written(title) })} value={choice} onChange={({ target }) => onChoose({ ...choices, [key]: target.value as Choice })} className={`${INPUT} w-auto! max-w-full min-w-44`} data-effect-choice={key}>
                  {ways.map((way) => <option key={way} value={way}>{wordOf(way)}</option>)}
                </select>
              )}
            </li>
          )
        })}
        {shown.length === 0 && <li className="px-3 py-2 text-label-sm text-secondary">{t('companyMap.graph.edit.effect.stay', { count: quiet.length, number: formatNumber(quiet.length) })}</li>}
      </ul>
      {!isAll && shown.length > 0 && quiet.length > 0 && <button type="button" onClick={() => setIsAll(true)} className={TEXT_BUTTON} data-effects-all="">{t('companyMap.graph.edit.effect.stay', { count: quiet.length, number: formatNumber(quiet.length) })}</button>}
    </section>
  )
}
