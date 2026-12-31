/**
 * TIM-3: how strong the models of a long run are (docs/specs/recovery-runs.md, "Which model does what"): the choice between Quick,
 * Recommended and Strong with what it costs, what the run waits for while a model is away, and which model did what.
 */
import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { ModelWord, RecoveryRun } from '@nexgile/platform-client'
import { modelLines } from '@nexgile/spec-model/run-report-words'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SPECS_FIELD } from '../components/specs-styles'
import { mayChooseModel, type PriceByWord } from '../model-words/model-words'
import { ModelWordButton } from '../model-words/ModelWordPicker'
import type { ModelWordsHere } from '../model-words/use-model-words'
import { Boxed, Tick } from './parts'
import { awayWords, wordHint, type RunModel } from './work-model'

/**
 * The word for a piece of long work, with the picker that every place has (TIM-2). `prices`: what this work costs by each word, where somebody can
 * say it. `onChange` null: the person cannot choose.
 */
export function WorkWord({ words, value, busy = false, prices = null, hint, labelClass = 'sr-only', onChange }: {
  words: ModelWordsHere
  /** Null: a run from before there was a choice. */
  value: ModelWord | null
  busy?: boolean
  prices?: PriceByWord | null
  /** What stands below it, in place of what the word means. */
  hint?: ReactNode
  labelClass?: string
  onChange: ((word: ModelWord) => void) | null
}) {
  const { t } = useTranslation()
  const id = useId()
  const before = value === null ? { label: t('specs.agent.chat.model.default'), hint: t('specs.recovery.models.before') } : undefined
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-work-word={value ?? ''}>
      <label id={`${id}-label`} htmlFor={id} className={labelClass}>{t('specs.recovery.tree.how.model')}</label>
      <ModelWordButton id={id} value={value} words={words} work="build" prices={prices} unset={before} disabled={onChange === null || busy} onChange={(word) => word && onChange?.(word)} labelledBy={`${id}-label`} describedBy={`${id}-hint`} buttonClass={`model-word-field ${SPECS_FIELD}`} />
      <div id={`${id}-hint`} className="text-label-sm text-foreground/70" aria-live="polite">{hint ?? t(value ? wordHint(value) : 'specs.recovery.models.before')}</div>
    </div>
  )
}

/** Whether a weaker model may go on while the one for a step is away. */
export function WeakerTick({ value, busy = false, onChange }: { value: boolean; busy?: boolean; onChange(value: boolean): void }) {
  const { t } = useTranslation()
  return (
    <Tick checked={value} busy={busy} onChange={onChange} data-recovery-weaker="">
      {t('specs.recovery.models.weaker')}
      <span className="block text-foreground/70">{t('specs.recovery.models.weakerHint')}</span>
    </Tick>
  )
}

export interface WorkModelChoice {
  word: ModelWord
  mayBeWeaker: boolean
}

/** The choice in the dialog that plans a run. Nothing while there is nothing to choose. */
export function WorkModelField({ words, value, busy, onChange }: { words: ModelWordsHere | null; value: WorkModelChoice; busy: boolean; onChange(value: WorkModelChoice): void }) {
  if (!mayChooseModel(words)) return null
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-recovery-model-choice={value.word}>
      <WorkWord words={words} value={value.word} busy={busy} labelClass="text-label-sm font-medium" onChange={(word) => onChange({ ...value, word })} />
      <WeakerTick value={value.mayBeWeaker} busy={busy} onChange={(mayBeWeaker) => onChange({ ...value, mayBeWeaker })} />
    </div>
  )
}

/** What stands behind the word in the facts of the run. */
export function ModelFact({ model, onChange }: { model: RunModel; /** Null for who cannot change it, or not now. */ onChange: (() => void) | null }) {
  const { t } = useTranslation()
  const { word } = model
  if (word === null) return <>{t('specs.recovery.models.before')}{onChange && <ChangeButton onChange={onChange} />}</>
  return (
    <>
      <span data-recovery-model={word}>{t(wordHint(word))}</span>
      <span className="block" data-recovery-may-be-weaker={model.mayBeWeaker}>{t(model.mayBeWeaker ? 'specs.recovery.models.mayBeWeaker' : 'specs.recovery.models.mayNotBeWeaker')}</span>
      {onChange && <ChangeButton onChange={onChange} />}
    </>
  )
}

const ChangeButton = ({ onChange }: { onChange(): void }) => {
  const { t } = useTranslation()
  return <SecondaryButton className="mt-1.5" onClick={onChange} data-recovery-press="model">{t('specs.recovery.models.change')}</SecondaryButton>
}

/** The models that the run waits for, or goes on without. */
export function ModelsAway({ model, state }: { model: RunModel; state: RecoveryRun['state'] }) {
  const { t } = useTranslation()
  if (model.away.length === 0) return null
  return (
    <div role="status" className="flex min-w-0 flex-col gap-2" data-recovery-models-away={model.away.length}>
      {model.away.map((a) => (
        <Boxed key={`${a.kind}:${a.model}`} data-recovery-model-away={a.why} data-recovery-model-replaced={String(a.isReplaced)}>
          {awayWords(a, { state, mayBeWeaker: model.mayBeWeaker }).map(({ key, values }) => t(key, { ...values, since: formatDateTime(values.since), next: values.next ? formatDateTime(values.next) : '' })).join(' ')}
        </Boxed>
      ))}
    </div>
  )
}

/** Which model did which step, one line for each step. */
export function ModelsDid({ did, newProduct }: { did: RunModel['did']; newProduct?: boolean }) {
  const { t } = useTranslation()
  const lines = modelLines(did, { t, number: formatNumber }, newProduct)
  if (lines.length === 0) return null
  return (
    <details className="min-w-0 text-label-sm" data-recovery-models-did={lines.length}>
      <summary className="cursor-pointer py-2.5 font-medium">{t('specs.recovery.models.didTitle')}</summary>
      <ul className="list-disc ps-5 text-foreground/80">{lines.map((line) => <li key={line} className="wrap-anywhere">{line}</li>)}</ul>
    </details>
  )
}
