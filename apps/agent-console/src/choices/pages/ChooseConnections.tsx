/** In a form that starts something, or that says how something starts: which of several connections of the area the run works with. */
import { type ReactNode, useId } from 'react'
import { Dot } from '../../runs/pages/StateMark.tsx'
import { useTexts } from '../../state/console.tsx'
import { type Chosen, type FormChoices, nameOfChoices } from '../chosen.ts'
import { fieldOfChoice } from '../later.ts'
import { leadsToWords, TONES, whoWords } from '../words.ts'
import { useFound } from './found.tsx'

export interface ChooseConnectionsProps {
  all: readonly FormChoices[]
  chosen: Chosen
  onChoose(next: Chosen): void
  /** What is wrong, by the name of the connection. */
  problems?: ReadonlyMap<string, ReactNode>
  isOff?: boolean
  /** A schedule or an address has nobody who chooses at the moment of the start. */
  hint?: string
}

export function ChooseConnections({ all, chosen, onChoose, problems, isOff = false, hint }: ChooseConnectionsProps) {
  return all.map((one) => <ChooseOne key={one.name} of={one} chosen={chosen[one.name] ?? null} onChoose={(key) => onChoose({ ...chosen, [one.name]: key })} problem={problems?.get(one.name) ?? null} isOff={isOff} hint={hint} />)
}

interface ChooseOneProps {
  of: FormChoices
  chosen: string | null
  onChoose(key: string): void
  problem: ReactNode
  isOff: boolean
  hint: string | undefined
}

function ChooseOne({ of, chosen, onChoose, problem, isOff, hint }: ChooseOneProps) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const { choices, usual } = of
  const { isLong, shown, field, more } = useFound(choices, nameOfChoices(of), isOff)
  // the chosen one stays in sight, whatever somebody looks for now
  const own = isLong && chosen !== null && !shown.some(({ key }) => key === chosen) ? choices.find(({ key }) => key === chosen) : undefined
  const isForNobody = !choices.some(({ isForYou }) => isForYou)
  return (
    <fieldset data-field={fieldOfChoice(of.name)} aria-describedby={[`${id}-hint`, problem !== null && `${id}-problem`].filter(Boolean).join(' ')} aria-invalid={problem !== null || undefined} className="min-w-0">
      <legend className="mb-1 font-medium wrap-anywhere">{t('choices.which', { name: nameOfChoices(of) })}</legend>
      <p id={`${id}-hint`} className="mb-2 text-label text-secondary">{isForNobody ? t('choices.none.yours') : (hint ?? t('choices.which.hint'))}</p>
      {field}
      <div className={isLong ? 'max-h-80 empty:hidden overflow-y-auto rounded-lg border p-1' : 'space-y-2'}>
        {[...(own ? [own] : []), ...shown].map((one) => (
          <label key={one.key} className={`relative flex min-h-11 items-start gap-3 px-3 py-2 ${isLong ? 'rounded-md' : 'rounded-lg border'} ${one.isForYou ? 'has-[:checked]:border-accent has-[:checked]:bg-accent-tint' : 'text-secondary'}`}>
            <input
              type="radio" name={id} value={one.key} checked={chosen === one.key} disabled={isOff || !one.isForYou} aria-invalid={problem !== null || undefined} onChange={() => onChoose(one.key)}
              className="mt-0.5 size-4 shrink-0"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium wrap-anywhere">
                {one.title}
                {one.key === usual && <span className="ms-2 text-label font-normal text-secondary">{t('choices.usual')}</span>}
              </span>
              {one.leadsTo && (
                <span className="flex min-w-0 items-baseline gap-1.5 text-label text-secondary">
                  <Dot tone={TONES[one.leadsTo.state]} className="translate-y-[-1px]" />
                  <span className="min-w-0 wrap-anywhere">{leadsToWords(texts, one.leadsTo)} · {t(`choices.state.${one.leadsTo.state}`)}</span>
                </span>
              )}
              {!one.isForYou && <span className="block text-label wrap-anywhere">{whoWords(texts, one.for) ?? t('choices.for.others')}</span>}
            </span>
          </label>
        ))}
      </div>
      {more}
      {problem !== null && <p id={`${id}-problem`} className="mt-1 text-label font-medium text-destructive">{problem}</p>}
    </fieldset>
  )
}
