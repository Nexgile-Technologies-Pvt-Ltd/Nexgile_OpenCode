/** What was wrong about an answer out of tables: the number, the time or the rows. Whoever answers for its meaning hears of it (docs/agents/questions.md). */
import { useId } from 'react'
import { useTexts } from '../state/console.tsx'
import { Button } from './Button.tsx'

export const WRONG = ['number', 'time', 'rows'] as const
export type Wrong = (typeof WRONG)[number]

export function WrongChoice({ value, onChange, isBusy = false }: { value: Wrong | null; onChange(value: Wrong | null): void; isBusy?: boolean }) {
  const { t } = useTexts()
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="text-label">
      <p id={id} className="mb-1 font-medium">
        {t('wrong.ask')}
      </p>
      <div className="flex flex-wrap gap-2">
        {WRONG.map((one) => (
          <Button key={one} aria-pressed={value === one} disabled={isBusy} onClick={() => onChange(value === one ? null : one)} className={value === one ? 'border-accent! ring-1 ring-accent' : ''}>
            {t(`wrong.${one}`)}
          </Button>
        ))}
      </div>
    </div>
  )
}
