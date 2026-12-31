/**
 * WHL-7: the start of a run for a product that has no code yet. It says what will be read before anything costs something,
 * and when nothing is written about the product, where the first sentences go.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createIdempotencyKey, RECOVERY_LIMITS, type RecoveryNewProduct, type RecoveryRun, type RecoveryRunList } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { useModelWords } from '../model-words/use-model-words'
import { Field } from '../parity/parts'
import { knowledgePath, projectSettingsPath } from '../paths'
import { AmountInput, Buttons, modelOfBody, RECOMMENDED, useAmountFault, type ProjectParams } from './dialogs'
import { amountOf, usd } from './model'
import { useSend } from './parts'
import { SourceRows } from './ProductTreeCards'
import { WorkModelField } from './WorkModel'

const LINK = 'inline-flex min-h-9 items-center font-medium text-accent underline underline-offset-4 pointer-coarse:min-h-11'

export function NewProductDialog({ client, params, place, product, may, onClose, onStale, onPlanned }: {
  client: SpecsClient
  params: ProjectParams
  place: { orgSlug: string; projectKey: string }
  product: RecoveryNewProduct
  may: Pick<RecoveryRunList, 'maySetBudget'>
  onClose(): void
  /** What the page shows is no longer what is there. */
  onStale(): void
  onPlanned(run: RecoveryRun): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const { busy, problem, send } = useSend(onStale)
  const [key] = useState(createIdempotencyKey)
  const [budget, setBudget] = useState('')
  const [model, setModel] = useState(RECOMMENDED)
  const [touched, setTouched] = useState(false)
  const words = useModelWords(client, params.orgId, params.projectId)
  const amountFault = useAmountFault()
  const fault = budget.trim() === '' ? null : amountFault(budget)
  const shown = touched ? fault : null
  const { hasText, read } = product
  return (
    <SettingsDialog
      name="recovery-new-product"
      title={t('specs.recovery.newProduct.title')}
      description={<p>{t('specs.recovery.newProduct.text')}</p>}
      wide
      scrollBody
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        setTouched(true)
        if (fault) return void document.getElementById(id)?.focus()
        if (hasText) void send(async () => onPlanned(await client.call('specs.recovery.create', { params, body: { ...(budget.trim() === '' ? {} : { budgetUsd: amountOf(budget)! }), ...modelOfBody(words, model) } }, { idempotencyKey: key })))
      }}
      actions={hasText ? <Buttons busy={busy} onClose={onClose} save={t('specs.recovery.newProduct.save')} /> : <SecondaryButton onClick={onClose}>{t('specs.project.cancel')}</SecondaryButton>}
    >
      {!hasText && (
        <div className="flex min-w-0 flex-col gap-2 text-label-sm" data-new-product-nothing="">
          <p>{t('specs.recovery.newProduct.nothing')}</p>
          <ul className="flex min-w-0 flex-col">
            <li><ShellLink href={projectSettingsPath(place.orgSlug, place.projectKey, 'general')} className={LINK}>{t('specs.recovery.newProduct.toDescription')}</ShellLink></li>
            <li><ShellLink href={knowledgePath(place.orgSlug, place.projectKey)} className={LINK}>{t('specs.recovery.newProduct.toKnowledge')}</ShellLink></li>
          </ul>
        </div>
      )}
      {read.length > 0 && (
        <section aria-labelledby={`${id}-read`} className="flex min-w-0 flex-col gap-1" data-new-product-read={read.length}>
          <h3 id={`${id}-read`} className="text-label-sm font-medium">{t('specs.recovery.newProduct.read')}</h3>
          <SourceRows read={read} isNew isBefore />
        </section>
      )}
      {hasText && (
        <>
          {may.maySetBudget && (
            <Field id={id} label={t('specs.recovery.budget.label')} hint={t('specs.recovery.newProduct.budgetHint', { amount: usd(RECOVERY_LIMITS.readingLeastUsd) })} fault={shown}>
              <AmountInput id={id} value={budget} busy={busy} fault={shown} hint onChange={setBudget} />
            </Field>
          )}
          <WorkModelField words={words} value={model} busy={busy} onChange={setModel} />
        </>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
