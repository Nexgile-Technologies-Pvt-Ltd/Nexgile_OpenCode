/** A connection that a schedule or an address names, and that its workflow does not have any more. Nothing starts until somebody takes it out. */
import { fieldOfChoice } from '../later.ts'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'

export function Lost({ name, takeOut }: { name: string; takeOut(): void }) {
  const { t } = useTexts()
  return (
    <div data-field={fieldOfChoice(name)} data-wrong="" className="flex flex-wrap items-center gap-2 text-label">
      <p className="min-w-0 font-medium wrap-anywhere text-destructive">{t('choices.lost', { name: visible(name) })}</p>
      <Button onClick={takeOut}>{t('choices.lost.takeOut')}</Button>
    </div>
  )
}
