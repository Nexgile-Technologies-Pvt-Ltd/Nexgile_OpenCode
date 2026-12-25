/**
 * What the models of an organisation's own AI server can do and cost (#1174), in Add and Edit connection: the tokens of their
 * context and of one answer, whether they read pictures, and their prices. One fold for each listed model, open when there is
 * only one. Everything is optional; the fields say what is taken without them.
 */
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formatNumber } from '../format'
import { EMPTY_MODEL_DETAILS, MODEL_DETAIL_NUMBERS, modelDetailProblem, type ModelDetailNumber, type ModelDetailsForm } from './ai-settings-org-model'

const LABELS: Readonly<Record<ModelDetailNumber, string>> = {
  contextWindow: 'web.settings.ai.modelContext',
  maxOutputTokens: 'web.settings.ai.modelAnswer',
  inputPrice: 'web.settings.ai.modelInputPrice',
  cachedInputPrice: 'web.settings.ai.modelCachedPrice',
  outputPrice: 'web.settings.ai.modelOutputPrice',
}
/** What the workspaces take when nothing is said (pi-agent-server's `buildCustomEndpointModelDef` and `output-limit.ts`). */
const WITHOUT: Readonly<Partial<Record<ModelDetailNumber, number>>> = { contextWindow: 131_072, maxOutputTokens: 32_768 }

export function AiModelDetailsFields({ id, models, details, disabled, showProblems, onChange }: {
  id: string
  models: readonly string[]
  details: Readonly<Record<string, ModelDetailsForm>>
  disabled: boolean
  showProblems: boolean
  onChange(model: string, details: ModelDetailsForm): void
}) {
  const { t } = useTranslation()
  return (
    <div id={id} tabIndex={-1} role="group" aria-labelledby={`${id}-label`} aria-describedby={`${id}-hint`} className="flex flex-col gap-1.5 outline-none" data-ai-model-details="">
      <span id={`${id}-label`} className="text-label-sm font-medium">{t('web.settings.ai.modelDetails')}</span>
      <p id={`${id}-hint`} className="text-label-sm text-foreground/70">{t('web.settings.ai.modelDetailsHint')}</p>
      {models.map((model, index) => (
        <ModelFold
          key={model}
          id={`${id}-${index}`}
          model={model}
          form={details[model] ?? EMPTY_MODEL_DETAILS}
          only={models.length === 1}
          disabled={disabled}
          showProblems={showProblems}
          onChange={next => onChange(model, next)}
        />
      ))}
    </div>
  )
}

function ModelFold({ id, model, form, only, disabled, showProblems, onChange }: {
  id: string
  model: string
  form: ModelDetailsForm
  only: boolean
  disabled: boolean
  showProblems: boolean
  onChange(details: ModelDetailsForm): void
}) {
  const { t } = useTranslation()
  const fold = useRef<HTMLDetailsElement>(null)
  // A number is not judged while it is typed: once its field is left, or with Save
  const [left, setLeft] = useState<ReadonlySet<ModelDetailNumber>>(() => new Set())
  const wrong = showProblems && MODEL_DETAIL_NUMBERS.some(field => modelDetailProblem(field, form[field]))
  // What is wrong is never behind a closed fold
  useEffect(() => {
    if (wrong && fold.current) fold.current.open = true
  }, [wrong])
  const priced = form.inputPrice.trim() !== '' || form.outputPrice.trim() !== ''
  return (
    <details ref={fold} open={only || undefined} className="rounded-md border border-border px-3 py-2" data-ai-model-fold={model}>
      <summary className="cursor-pointer text-label-sm">
        <span className="break-all font-mono">{model}</span>
        {!priced && <span className="ml-2 text-foreground/70">{t('web.settings.ai.modelNoPrice')}</span>}
      </summary>
      {/* Each field takes three rows of the grid (label, box, problem), so the boxes beside each other stay on one line */}
      <div className="mt-3 grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2">
        {MODEL_DETAIL_NUMBERS.map(field => {
          const problem = showProblems || left.has(field) ? modelDetailProblem(field, form[field]) : null
          const without = WITHOUT[field]
          return (
            <div key={field} className="row-span-3 mb-1 grid min-w-0 grid-cols-1 grid-rows-subgrid">
              <label htmlFor={`${id}-${field}`} className="self-end text-label-sm">{t(LABELS[field])}</label>
              <input
                id={`${id}-${field}`}
                value={form[field]}
                disabled={disabled}
                inputMode={field === 'contextWindow' || field === 'maxOutputTokens' ? 'numeric' : 'decimal'}
                maxLength={20}
                autoComplete="off"
                placeholder={without === undefined ? undefined : formatNumber(without)}
                aria-invalid={problem ? true : undefined}
                aria-describedby={problem ? `${id}-${field}-error` : undefined}
                data-ai-model-field={field}
                onBlur={() => setLeft(current => new Set([...current, field]))}
                onChange={event => onChange({ ...form, [field]: event.target.value })}
                className={`h-9 w-full min-w-0 rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent ${problem ? 'border-destructive' : 'border-border'}`}
              />
              {problem && <p id={`${id}-${field}-error`} className="text-label-sm text-destructive">{t(problem.key, problem.values)}</p>}
            </div>
          )
        })}
        <div className="row-span-3 mb-1 grid min-w-0 grid-cols-1 grid-rows-subgrid">
          <label className="row-start-2 flex min-h-9 items-center gap-2 text-label-sm">
            <input type="checkbox" checked={form.readsImages} disabled={disabled} data-ai-model-field="readsImages" onChange={event => onChange({ ...form, readsImages: event.target.checked })} />
            {t('web.settings.ai.modelReadsImages')}
          </label>
        </div>
      </div>
    </details>
  )
}
