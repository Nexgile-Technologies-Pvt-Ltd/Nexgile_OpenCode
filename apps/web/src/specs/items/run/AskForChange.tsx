/**
 * **Ask for a change** (CWK-2): a person who read what a run made writes what should be different. The words go into the same thread,
 * and the run gets another round. They stay when the platform refuses them, and when the window is closed before they are sent.
 */
import { useId, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { CLOUD_RUN_STEP_LIMITS, type CloudRun } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import { PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { SettingsDialog } from '../../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../../components/parts'
import { SPECS_FIELD } from '../../components/specs-styles'
import { useOneAction } from '../../hooks/useOneAction'
import { pasteQuestion } from '../../markdown-paste'
import { PersonalDataHint } from '../../personal-data/PersonalDataHint'
import { Submitter } from '../../submission'
import { changeProblem } from '../cloud-run-model'
import { dollars, isNearLimit } from './run-model'

const MAX = CLOUD_RUN_STEP_LIMITS.changeChars

export interface AskForChangeProps {
  run: CloudRun
  /** The words so far: the page keeps them. */
  text: string
  onText(text: string): void
  onAsk(text: string, idempotencyKey: string): Promise<void>
  onClose(): void
}

export function AskForChange({ run, text, onText, onAsk, onClose }: AskForChangeProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const id = useId()
  const field = useRef<HTMLTextAreaElement>(null)
  const { busy, problem, run: once } = useOneAction(changeProblem)
  // The same words sent again after an answer that never came are one change
  const submitter = useRef<Submitter<string, void> | null>(null)
  submitter.current ??= new Submitter((body, key) => onAsk(body, key))
  const words = text.trim()
  const over = words.length - MAX
  return (
    <SettingsDialog
      name="ask-for-change"
      title={t('specs.cloudRun.change.title')}
      description={<p>{t('specs.cloudRun.change.explain')}</p>}
      wide
      busy={busy}
      onClose={onClose}
      onSubmit={() => {
        if (words === '' || over > 0) return field.current?.focus()
        void once(async () => {
          const sent = await submitter.current!.submit(words)
          if (sent.kind === 'failed') throw sent.error
          if (sent.kind === 'busy') return
          onText('')
          onClose()
        })
      }}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || words === '' || over > 0} aria-disabled={busy || words === '' || over > 0} data-run-change-send="">
            {t(busy ? 'specs.cloudRun.change.sending' : 'specs.cloudRun.change.send')}
          </PrimaryButton>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-text`} className="text-label-sm font-medium">{t('specs.cloudRun.change.label')}</label>
        <textarea
          ref={field}
          id={`${id}-text`}
          rows={6}
          dir="auto"
          autoFocus
          value={text}
          readOnly={busy}
          aria-invalid={over > 0 ? true : undefined}
          aria-describedby={over > 0 ? `${id}-over` : undefined}
          onChange={(event) => onText(event.target.value)}
          className={`${SPECS_FIELD} h-auto min-h-24 py-2`}
          onPaste={pasteQuestion}
          data-run-change-text=""
        />
        {over > 0 && <p id={`${id}-over`} role="alert" className="text-label-sm text-destructive">{t('specs.cloudRun.change.tooLong', { count: over, n: formatNumber(over, { locale }), max: formatNumber(MAX, { locale }) })}</p>}
        <PersonalDataHint text={text} onHide={onText} />
      </div>
      {isNearLimit(run) && (
        <p className="text-label-sm" data-run-change-limit="">{t('specs.cloudRun.change.nearLimit', { spent: dollars(run.spentUsd ?? 0, locale), limit: dollars(run.budgetUsd, locale) })}</p>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
