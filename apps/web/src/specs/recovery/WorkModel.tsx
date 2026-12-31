/**
 * TIM-3: how strong the models of a long run are (docs/specs/recovery-runs.md, "Which model does what"): the choice between Quick,
 * Recommended and Strong with what it costs, what the run waits for while a model is away, and which model did what.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { MODEL_WORDS, type ModelWord, type ProjectModelWords, type RecoveryRun } from '@nexgile/platform-client'
import { modelLines } from '@nexgile/spec-model/run-report-words'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { mayChooseModel, MODEL_WORD_NAMES, modelWordTip } from '../model-words/model-words'
import { Boxed, Tick } from './parts'
import { awayWords, wordHint, type RunModel } from './work-model'

/** In the order of what they cost. */
const WORDS = [...MODEL_WORDS].sort((a, b) => ['quick', 'recommended', 'strong'].indexOf(a) - ['quick', 'recommended', 'strong'].indexOf(b))

/** The three words beside each other. `onChange` null: the person cannot choose. */
export function WordSegments({ words, value, busy = false, onChange }: { words: ProjectModelWords; value: ModelWord | null; busy?: boolean; onChange: ((word: ModelWord) => void) | null }) {
  const { t } = useTranslation()
  const id = useId()
  return (
    <fieldset className="min-w-0" disabled={onChange === null || busy}>
      <legend className="sr-only">{t('specs.recovery.tree.how.model')}</legend>
      <div data-specs-segments="compact" className="inline-flex max-w-full flex-wrap border border-border">
        {WORDS.map((word) => (
          <label key={word} title={modelWordTip(word, words, t) || undefined} className={`inline-flex items-center justify-center px-2.5 py-1 text-center text-label-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent pointer-coarse:min-h-11 ${onChange ? 'cursor-pointer' : ''} ${value === word ? 'bg-accent-solid text-on-accent' : 'text-foreground/80 hover:bg-foreground/5'}`}>
            <input type="radio" name={`${id}-model`} value={word} checked={value === word} onChange={() => onChange?.(word)} className="sr-only" data-tree-model={word} />
            {t(MODEL_WORD_NAMES[word])}
          </label>
        ))}
      </div>
    </fieldset>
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
export function WorkModelField({ words, value, busy, onChange }: { words: ProjectModelWords | null; value: WorkModelChoice; busy: boolean; onChange(value: WorkModelChoice): void }) {
  const { t } = useTranslation()
  if (!mayChooseModel(words)) return null
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-recovery-model-choice={value.word}>
      <p aria-hidden="true" className="text-label-sm font-medium">{t('specs.recovery.tree.how.model')}</p>
      <WordSegments words={words} value={value.word} busy={busy} onChange={(word) => onChange({ ...value, word })} />
      <p className="text-label-sm text-foreground/70" aria-live="polite">{t(wordHint(value.word))}</p>
      <WeakerTick value={value.mayBeWeaker} busy={busy} onChange={(mayBeWeaker) => onChange({ ...value, mayBeWeaker })} />
    </div>
  )
}

/** What stands behind the word in the facts of the run. */
export function ModelFact({ model, words, onChange }: { model: RunModel; words: ProjectModelWords | null; /** Null for who cannot change it, or not now. */ onChange: (() => void) | null }) {
  const { t } = useTranslation()
  const { word } = model
  if (word === null) return <>{t('specs.recovery.models.before')}{onChange && <ChangeButton onChange={onChange} />}</>
  return (
    <>
      <span title={modelWordTip(word, words, t) || undefined} data-recovery-model={word}>{t(wordHint(word))}</span>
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
export function ModelsDid({ did }: { did: RunModel['did'] }) {
  const { t } = useTranslation()
  const lines = modelLines(did, { t, number: formatNumber })
  if (lines.length === 0) return null
  return (
    <details className="min-w-0 text-label-sm" data-recovery-models-did={lines.length}>
      <summary className="cursor-pointer py-2.5 font-medium">{t('specs.recovery.models.didTitle')}</summary>
      <ul className="list-disc ps-5 text-foreground/80">{lines.map((line) => <li key={line} className="wrap-anywhere">{line}</li>)}</ul>
    </details>
  )
}
