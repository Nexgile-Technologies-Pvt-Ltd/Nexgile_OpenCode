/** Where what agents remember may be kept besides the database of a Runtime, for all areas (REM-1, docs/agents/memory.md): left to them, nowhere, or only at some memory services. */
import { useTranslation } from 'react-i18next'
import { Card, type CardProps, Choice, Fact } from './parts'
import { type MemoryChoice, memoryChoiceOf, memoryServicesOf, withMemory, withMemoryService } from './rules'
import { memoryServiceName, memoryWord } from './words'

const CHOICES: readonly MemoryChoice[] = ['areas', 'nowhere', 'some']

export function Memory({ rules, edit }: CardProps) {
  const { t } = useTranslation()
  const choice = memoryChoiceOf(rules)
  const services = memoryServicesOf(rules)
  return (
    <Card title={t('studio.contentRules.memory.title')} name="memory">
      <p className="text-label-sm text-secondary">{t('studio.contentRules.memory.about')}</p>
      {edit ? (
        <Choice name="memory" label={t('studio.contentRules.memory.where')} value={choice} options={CHOICES.map((one) => [one, memoryWord(t, one)] as const)} onChange={(next) => edit.choose(withMemory(next))} />
      ) : <Fact name="memory" label={t('studio.contentRules.memory.where')}>{memoryWord(t, choice)}</Fact>}
      {/* they stay while nothing is ticked: the last one that somebody takes away keeps the focus */}
      {choice !== 'areas' && edit && (
        <fieldset className="min-w-0">
          <legend className="sr-only">{t('studio.contentRules.memory.some')}</legend>
          <div className="grid min-w-0 gap-x-4 sm:grid-cols-2">
            {services.map(({ id, isAllowed }) => (
              <label key={id} className="flex min-h-9 min-w-0 cursor-pointer items-center gap-2 rounded-md px-1 text-label-sm hover:bg-fill-hover has-focus-visible:ring-2 has-focus-visible:ring-accent max-md:min-h-11">
                <input type="checkbox" checked={isAllowed} onChange={() => edit.choose(withMemoryService(id, !isAllowed))} className="size-4 shrink-0 accent-[var(--accent-solid)] outline-none" data-rules-memory={id} />
                <span className="min-w-0 wrap-anywhere">{memoryServiceName(id)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {choice === 'some' && !edit && (
        <ul role="list" className="flex min-w-0 flex-wrap gap-1.5" data-rules-memory-services="">
          {services.filter(({ isAllowed }) => isAllowed).map(({ id }) => <li key={id} className="max-w-full rounded-full bg-fill-selected px-2.5 py-0.5 text-label-sm wrap-anywhere">{memoryServiceName(id)}</li>)}
        </ul>
      )}
    </Card>
  )
}
