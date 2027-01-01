/** Several words, each a button that is pressed or not: those that were heard of before, and others that somebody types. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { SecondaryButton } from '../../pages/page-parts'
import { FIELD, FOCUS, LABEL } from './parts'

export interface Option {
  value: string
  label: string
}

export function WordChoice({ label, hint, options, chosen, max, maxLength = 100, isWord, canAdd = true, disabled, problem = null, name, onChange }: {
  label: string; hint: string; options: readonly Option[]; chosen: readonly string[]; max: number; maxLength?: number; /** Whether what was typed can be one. */ isWord?: (word: string) => boolean
  canAdd?: boolean; disabled: boolean; problem?: string | null; name: string; onChange(words: string[]): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState('')
  const [isWrong, setWrong] = useState(false)
  const known = new Set(options.map(({ value }) => value))
  const all = [...options, ...chosen.filter((one) => !known.has(one)).map((value) => ({ value, label: value }))]
  const isFull = chosen.length >= max
  const add = () => {
    const word = typed.trim()
    if (word === '') return
    if (isFull || (isWord && !isWord(word))) return setWrong(true)
    if (!chosen.some((one) => one.toLowerCase() === word.toLowerCase())) onChange([...chosen, word])
    setTyped('')
  }
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby={`${id}-hint${problem ? ` ${id}-problem` : ''}`} data-words={name}>
      <legend className={`${LABEL} mb-1`}>{label}</legend>
      {all.length > 0 && (
        <div className="flex max-h-48 min-w-0 flex-wrap gap-1.5 overflow-y-auto p-0.5">
          {all.map(({ value, label: says }) => {
            const isOn = chosen.includes(value)
            return (
              <button key={value} type="button" aria-pressed={isOn} disabled={disabled || (!isOn && isFull)} onClick={() => onChange(isOn ? chosen.filter((one) => one !== value) : [...chosen, value])} data-word={value}
                className={`inline-flex min-h-8 max-w-full items-center rounded-full border px-3 py-1 text-start text-label-sm font-medium wrap-anywhere disabled:opacity-50 pointer-coarse:min-h-11 ${FOCUS} ${isOn ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-background hover:bg-fill-hover'}`}
              ><bdi>{written(says)}</bdi></button>
            )
          })}
        </div>
      )}
      {canAdd && (
        <div className="flex min-w-0 max-w-sm gap-2">
          <input type="text" enterKeyHint="done" value={typed} maxLength={maxLength} disabled={disabled} dir="auto" autoComplete="off" autoCapitalize="off" spellCheck={false} aria-label={t('web.incidents.form.another', { what: label })} placeholder={t('web.incidents.form.anotherPlaceholder')} aria-invalid={isWrong || undefined}
            onChange={({ target }) => { setTyped(target.value); setWrong(false) }} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add() } }} className={`${FIELD} h-9 w-full pointer-coarse:h-11`} data-word-typed="" />
          <SecondaryButton onClick={add} disabled={disabled || typed.trim() === ''} className="min-h-9 shrink-0" data-word-add="">{t('web.incidents.form.add')}</SecondaryButton>
        </div>
      )}
      <p id={`${id}-hint`} className="text-label-sm text-secondary">{hint}</p>
      {(problem || isWrong) && <p id={`${id}-problem`} role="alert" className="text-label-sm text-destructive">{problem ?? t(isFull ? 'web.incidents.form.full' : 'web.incidents.form.notOne', { count: max })}</p>}
    </fieldset>
  )
}
