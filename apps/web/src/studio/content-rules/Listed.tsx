/**
 * What of other companies may be used beside the Runtime and its own boxes, for all areas: left to them, nothing, or only some by name. Where agents
 * remember (REM-1, docs/agents/memory.md), where their code and browsers run (APP-4, docs/agents/outside-places.md), and which services of clouds may read
 * texts to check them (GRD-7, docs/agents/cloud-checks.md).
 */
import { useTranslation } from 'react-i18next'
import { Card, type CardProps, Choice, Fact } from './parts'
import { type ListedChoice, listedChoiceOf, listedOf, type ListedPart, withListed, withOneListed } from './rules'
import { listedName, listedWord } from './words'

const CHOICES: readonly ListedChoice[] = ['areas', 'nowhere', 'some']

function Listed({ rules, edit, part, name, title, about, where }: CardProps & { part: ListedPart; /** Of its fields. */ name: string; title: string; about: string; where: string }) {
  const { t } = useTranslation()
  const choice = listedChoiceOf(part, rules)
  const all = listedOf(part, rules)
  return (
    <Card title={title} name={name}>
      <p className="text-label-sm text-secondary">{about}</p>
      {edit ? (
        <Choice name={name} label={where} value={choice} options={CHOICES.map((one) => [one, listedWord(t, part, one)] as const)} onChange={(next) => edit.choose(withListed(part, next))} />
      ) : <Fact name={name} label={where}>{listedWord(t, part, choice)}</Fact>}
      {/* they stay while nothing is ticked: the last one that somebody takes away keeps the focus */}
      {choice !== 'areas' && edit && (
        <fieldset className="min-w-0">
          <legend className="sr-only">{listedWord(t, part, 'some')}</legend>
          <div className="grid min-w-0 gap-x-4 sm:grid-cols-2">
            {all.map(({ id, isAllowed }) => (
              <label key={id} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-accent max-md:min-h-11">
                <input type="checkbox" checked={isAllowed} onChange={() => edit.choose(withOneListed(part, id, !isAllowed))} className="size-4 shrink-0 accent-[var(--accent-solid)] outline-none" {...{ [`data-rules-${name}`]: id }} />
                <span className="min-w-0 wrap-anywhere">{listedName(part, id)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {choice === 'some' && !edit && (
        <ul role="list" className="flex min-w-0 flex-wrap gap-1.5" data-rules-listed={name}>
          {all.filter(({ isAllowed }) => isAllowed).map(({ id }) => <li key={id} className="max-w-full rounded-full bg-fill-selected px-2.5 py-0.5 text-label-sm wrap-anywhere">{listedName(part, id)}</li>)}
        </ul>
      )}
    </Card>
  )
}

export function Memory(props: CardProps) {
  const { t } = useTranslation()
  return <Listed {...props} part="memory" name="memory" title={t('studio.contentRules.memory.title')} about={t('studio.contentRules.memory.about')} where={t('studio.contentRules.memory.where')} />
}

export function RunsOutside(props: CardProps) {
  const { t } = useTranslation()
  return <Listed {...props} part="outside" name="runs" title={t('studio.contentRules.runs.title')} about={t('studio.contentRules.runs.about')} where={t('studio.contentRules.runs.where')} />
}

export function Clouds(props: CardProps) {
  const { t } = useTranslation()
  return <Listed {...props} part="clouds" name="clouds" title={t('studio.contentRules.clouds.title')} about={t('studio.contentRules.clouds.about')} where={t('studio.contentRules.clouds.where')} />
}
