/** From here to there: two days, two amounts or two numbers, of which one can be missing (BLD-3). */
import { useId, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { asTyped } from '@nexgile/ui/typed-number'
import { SecondaryButton } from '../../../pages/page-parts'
import { FILTER_FIELD } from '../../layout'
import { PANEL, usePanel } from './panel'

export type Ends = readonly [from: string | null, to: string | null]
export interface BetweenFormProps {
  way: 'days' | 'money' | 'number'
  now: Ends
  /** Both null: every one. */
  onSet(ends: Ends): void
}

const PLAIN = /^-?\d{1,15}(?:[.,]\d{1,6})?$/
/** "1,250" and "1.250" are 1250 for some people and 1.25 for others. Nobody guesses which. */
const TWO_WAYS = /^-?[1-9]\d{0,2}[.,]\d{3}$/
/** What was typed, or why it is no such pair. */
export function endsIn(way: BetweenFormProps['way'], typed: Ends): { ends: Ends } | { wrong: 'number' | 'order' } {
  const said = typed.map((end) => end?.trim() || null)
  if (way !== 'days' && said.some((end) => end !== null && (!PLAIN.test(end) || TWO_WAYS.test(end) || (way === 'money' && end.startsWith('-'))))) return { wrong: 'number' }
  const [from, to] = said.map((end) => end?.replace(',', '.') ?? null) as [string | null, string | null]
  if (from !== null && to !== null && (way === 'days' ? from > to : Number(from) > Number(to))) return { wrong: 'order' }
  return { ends: [from, to] }
}

export function BetweenForm({ way, now, onSet }: BetweenFormProps) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState<Ends>([now[0] && asTyped(now[0]), now[1] && asTyped(now[1])])
  const [wrong, setWrong] = useState<'number' | 'order' | null>(null)
  const send = (event: FormEvent) => {
    event.preventDefault()
    const said = endsIn(way, typed)
    setWrong('wrong' in said ? said.wrong : null)
    if ('ends' in said) onSet(said.ends)
  }
  const field = (nth: 0 | 1, label: string) => (
    <label className="flex min-w-0 flex-1 basis-28 flex-col gap-1 text-label-sm">
      <span className="text-secondary">{label}</span>
      <input
        type={way === 'days' ? 'date' : 'text'} inputMode={way === 'days' ? undefined : 'decimal'} autoComplete="off" value={typed[nth] ?? ''} aria-invalid={wrong !== null || undefined} aria-describedby={wrong ? `${id}-wrong` : undefined}
        onChange={({ target }) => setTyped(nth === 0 ? [target.value || null, typed[1]] : [typed[0], target.value || null])} className={`${FILTER_FIELD} h-9 w-full text-label-sm max-sm:h-11`} data-between={nth === 0 ? 'from' : 'to'}
      />
    </label>
  )
  return (
    <form onSubmit={send} noValidate className="flex min-w-0 flex-col gap-2 p-3" data-between-form={way}>
      <div className="flex min-w-0 flex-wrap gap-2">{field(0, t(way === 'money' ? 'studio.registry.between.fromMoney' : 'studio.registry.between.fromLabel'))}{field(1, t(way === 'money' ? 'studio.registry.between.toMoney' : 'studio.registry.between.toLabel'))}</div>
      {wrong && <p id={`${id}-wrong`} role="alert" className="text-label-sm text-destructive">{t(wrong === 'number' ? 'studio.registry.between.noNumber' : 'studio.registry.between.wrongOrder')}</p>}
      <SecondaryButton type="submit" className="self-start px-3 text-label-sm max-sm:min-h-11" data-between-set="">{t('studio.registry.between.show')}</SecondaryButton>
    </form>
  )
}

/** The same as the panel of a filter. */
export function BetweenPanel({ label, onClose, onOutside, ...form }: BetweenFormProps & { label: string; onClose(): void; onOutside(): void }) {
  const panel = usePanel(onOutside, (box) => box.querySelector('input'))
  return (
    <div ref={panel} role="dialog" aria-label={label} onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() } }} className={PANEL} data-registry-choices="">
      <BetweenForm {...form} />
    </div>
  )
}
