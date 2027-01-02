/**
 * "Writes only in the languages of your company" of an agent (END-5, docs/agents/their-language.md): a switch, the languages one below the other, and
 * the one for whoever writes in another language. Without it, everybody is answered in the language in which they write.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { WRITTEN_LANGUAGES, type Json, type WrittenLanguage } from '@nexgile/agent-spec/schema'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { activeLanguage, formatLanguageName, formatList } from '../../format'
import { FOCUS } from '../changes/parts'
import { ChoiceInput } from '../form/inputs'
import { SwitchRow } from './SwitchRow'

/** As many as the file may name. */
const MOST = 20

const isWritten = (one: Json | undefined): one is WrittenLanguage => (WRITTEN_LANGUAGES as readonly unknown[]).includes(one)
const fieldsOf = (value: Json | undefined): { readonly [name: string]: Json | undefined } => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value : {})
/** What can be read of it: somebody can be in the middle of writing it in the view "Code". */
export function languagesOf(value: Json | undefined): { only: WrittenLanguage[]; others: WrittenLanguage | undefined } {
  const { only, others } = fieldsOf(value)
  const read = [...new Set(Array.isArray(only) ? only.filter(isWritten) : [])]
  return { only: read, others: isWritten(others) && read.includes(others) ? others : read[0] }
}

/** The field with other languages in it. The one for everybody else stays while it is still there. */
function withLanguages(value: Json | undefined, only: readonly WrittenLanguage[]): Json {
  const { others } = fieldsOf(value)
  return { only: [...only], ...(isWritten(others) && only.includes(others) && { others }) }
}

/** The language of the person who turns it on, since a company mostly writes in that one. */
const firstLanguage = (): WrittenLanguage => {
  const own = activeLanguage().split('-')[0]
  return isWritten(own) ? own : 'en'
}

export interface LanguagesRowProps {
  /** What stands in the file. Undefined: nothing. */
  value: Json | undefined
  disabled: boolean
  /** The first sentence of the check about it. */
  problem: string | null
  hint?: string | null
  onSet(value: Json | undefined): void
}

export function LanguagesRow({ value, disabled, problem, hint, onSet }: LanguagesRowProps) {
  const { t } = useTranslation()
  const id = useId()
  const [isOpen, setIsOpen] = useState(false)
  const add = useRef<HTMLDivElement>(null)
  const isOn = value !== undefined
  const { only, others } = languagesOf(value)
  const named = (languages: readonly WrittenLanguage[]) => languages.map((one) => ({ value: one, label: formatLanguageName(one) })).sort((a, b) => a.label.localeCompare(b.label, activeLanguage()))
  const free = WRITTEN_LANGUAGES.filter((one) => !only.includes(one))
  const turn = (): void => {
    setIsOpen(!isOn)
    onSet(isOn ? undefined : { only: [firstLanguage()] })
  }
  const take = (gone: WrittenLanguage): void => {
    onSet(withLanguages(value, only.filter((one) => one !== gone)))
    focusSoon(() => add.current?.querySelector('select') ?? null)
  }
  const follows = (): string => {
    if (others === undefined) return t('studio.edit.languages.half')
    const words = { languages: formatList(only.map((one) => formatLanguageName(one))), others: formatLanguageName(others) }
    return only.length === 1 ? t('studio.edit.languages.one', words) : t('studio.edit.languages.on', words)
  }
  return (
    <SwitchRow
      name={t('studio.edit.languages')} mark="languages" isOn={isOn} disabled={disabled} problem={problem} hint={hint} onTurn={turn} about={isOn ? follows() : t('studio.edit.languages.about')}
      more={isOn ? { words: t('studio.edit.languages.choose'), label: t('studio.edit.languages.choose.label') } : null} isOpen={isOn && isOpen} onOpen={() => setIsOpen(!isOpen)}
    >
      <div className="flex min-w-0 flex-col gap-3">
        <ul aria-label={t('studio.edit.languages.list')} className="flex min-w-0 flex-wrap gap-1.5">
          {only.map((one) => (
            <li key={one} data-language={one} className="inline-flex min-h-7 items-center gap-1 rounded-md border border-border bg-background ps-2 pe-1">
              <span className="pe-1">{formatLanguageName(one)}</span>
              {!disabled && only.length > 1 && (
                <button type="button" aria-label={t('studio.form.takeEntry', { name: formatLanguageName(one) })} title={t('studio.form.takeEntry', { name: formatLanguageName(one) })} onClick={() => take(one)} className={`grid size-6 shrink-0 place-items-center rounded hover:bg-fill-hover ${FOCUS}`}>
                  <X aria-hidden="true" className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
        {!disabled && only.length < MOST && (
          <div ref={add} className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-add`} className="text-label-sm">{t('studio.edit.languages.add')}</label>
            <ChoiceInput id={`${id}-add`} value={null} options={named(free)} isRequired disabled={disabled} onCommit={(next) => { if (isWritten(next ?? undefined)) onSet(withLanguages(value, [...only, next as WrittenLanguage])) }} />
          </div>
        )}
        {only.length > 1 && (
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-others`} className="text-label-sm">{t('studio.edit.languages.others')}</label>
            <ChoiceInput id={`${id}-others`} value={others ?? null} options={named(only)} isRequired disabled={disabled} onCommit={(next) => { if (next) onSet({ only: [...only], others: next }) }} />
          </div>
        )}
        <p className="text-label-sm text-secondary">{t('studio.edit.languages.seen')}</p>
      </div>
    </SwitchRow>
  )
}
