/** CWK-7: the choice between Recommended, Strong and Quick with its label and one sentence on what it does: in the dialog of a run, an automation, a skill. */
import { useTranslation } from 'react-i18next'
import { MODEL_WORDS, type ModelWord, type ProjectModelWords } from '@nexgile/platform-client'
import { MODEL_WORD_NAMES, modelWordHint, modelWordTip } from './model-words'

export interface ModelWordSelectProps {
  id: string
  /** Null: `unset` is chosen. */
  value: ModelWord | null
  words: ProjectModelWords
  onChange(word: ModelWord | null): void
  disabled?: boolean
  /** The entry for "nobody chose one here", where that is something else than Recommended. */
  unset?: { label: string; hint: string }
  labelClass?: string
  selectClass: string
  hintClass?: string
}

export function ModelWordSelect({ id, value, words, onChange, disabled, unset, labelClass = 'text-label-sm font-medium', selectClass, hintClass = 'text-label-sm text-foreground/70' }: ModelWordSelectProps) {
  const { t } = useTranslation()
  const tip = value === null ? '' : modelWordTip(value, words, t)
  return (
    <>
      <label htmlFor={id} className={labelClass}>{t('specs.modelWord.label')}</label>
      <select
        id={id}
        className={selectClass}
        value={value ?? ''}
        disabled={disabled}
        aria-describedby={`${id}-hint`}
        title={tip || undefined}
        onChange={event => onChange(event.target.value === '' ? null : event.target.value as ModelWord)}
        data-model-word-choice={value ?? ''}
      >
        {unset && <option value="">{unset.label}</option>}
        {MODEL_WORDS.map(word => <option key={word} value={word}>{t(MODEL_WORD_NAMES[word])}</option>)}
      </select>
      <p id={`${id}-hint`} className={hintClass}>{value === null && unset ? unset.hint : t(modelWordHint(value ?? 'recommended', words))}</p>
    </>
  )
}
