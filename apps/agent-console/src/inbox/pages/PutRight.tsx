/** A no that puts several things right at once: which day, which customer, which address is meant. What nobody changes stays as it is. */
import { useId, useState, type FormEvent } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { visible } from '../../ui/outside.ts'
import { allIn, type Correction, correctionsOf } from '../corrections.ts'
import type { Approval } from '../words.ts'

const SAYS = { reading: 'inbox.decide.other.reason', address: 'inbox.decide.other.address', phone: 'inbox.decide.other.phone', nobody: 'inbox.decide.other.nobody', colleague: 'inbox.decide.other.colleague', came: 'inbox.decide.other.came', record: 'inbox.decide.other.record', time: 'inbox.decide.other.time' } as const
/** How the field is named in which the right one is chosen. */
const NAMED = { reading: 'reading', address: 'address', phone: 'address', nobody: 'address', colleague: 'address', came: 'record', record: 'record', time: 'time' } as const

export interface PutRightProps {
  view: Approval
  isOff: boolean
  onSend(reason: string, wanted: Record<string, unknown> | null): void
}
export function PutRight({ view, isOff, onSend }: PutRightProps) {
  const { t, language } = useTexts()
  const id = useId()
  const all = correctionsOf(view, language)
  const [chosen, setChosen] = useState<Record<number, number>>({})
  const [isEmpty, setEmpty] = useState(false)
  const send = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    const form = event.currentTarget
    const more = (form.elements.namedItem('more') as HTMLTextAreaElement).value.trim()
    const taken = all.flatMap((one, at) => { const way = one.ways[chosen[at] ?? -1]; return way ? [{ ...one, way }] : [] })
    setEmpty(taken.length === 0)
    if (taken.length === 0) return form.querySelector('select')?.focus()
    const words = taken.map(({ kind, written, way: { value } }) => t(SAYS[kind], kind === 'record' ? { value, took: written } : { value, written }))
    onSend([...words, ...(more === '' ? [] : [more])].join('\n'), allIn(view.input, taken.map(({ way }) => way.wanted)))
  }
  return (
    <form onSubmit={send} className="space-y-3">
      <p className="text-label text-secondary">{t(view.isTheirsAlone ? 'inbox.right.own' : 'inbox.right.more')}</p>
      {all.map(({ kind, written, ways }, at) => (
        <label key={at} className="block min-w-0 text-label">
          <span className="mb-1 block font-medium break-words">{t(`inbox.right.${NAMED[kind]}`, { written: visible(written) })}</span>
          <select
            value={chosen[at] ?? ''}
            aria-invalid={isEmpty || undefined}
            aria-describedby={isEmpty ? `${id}-empty` : undefined}
            onChange={({ target: { value } }) => {
              setEmpty(false)
              setChosen(({ [at]: _, ...rest }) => (value === '' ? rest : { ...rest, [at]: Number(value) }))
            }}
            className={FIELD}
          >
            <option value="">{t('inbox.right.stays')}</option>
            {ways.map(({ name }, which) => <option key={which} value={which}>{visible(name)}</option>)}
          </select>
        </label>
      ))}
      {isEmpty && <p id={`${id}-empty`} role="alert" className="text-label font-medium text-destructive">{t('inbox.right.none')}</p>}
      <label className="block text-label">
        <span className="mb-1 block font-medium">{t('inbox.right.words')}</span>
        <textarea name="more" rows={2} className={`${FIELD} py-1`} />
      </label>
      <Button type="submit" disabled={isOff}>{t('inbox.right.send')}</Button>
    </form>
  )
}
