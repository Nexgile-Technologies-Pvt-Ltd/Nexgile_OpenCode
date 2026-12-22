/**
 * Make a work item for a finding's fix (IMP-10). Everyone on the project reads the work item, so the dialog says so and
 * proposes a title that names the file and not the weakness; the service refuses the finding's own words.
 */
import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SecurityFinding } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton, TextField } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { fileOf, findingProblem, type FindingProblem } from './model'

const TITLE_MAX = 300
const PURPOSE_MAX = 4_000

export function MakeWorkItemDialog({ finding, onMake, onClose }: { finding: SecurityFinding; onMake(body: { title: string; purpose?: string }): Promise<void>; onClose(): void }) {
  const { t } = useTranslation()
  const id = useId()
  const file = fileOf(finding)
  const [title, setTitle] = useState(() => (file ? t('specs.security.workItem.title', { file }) : t('specs.security.workItem.titleNoFile')).slice(0, TITLE_MAX))
  const [purpose, setPurpose] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<FindingProblem | null>(null)
  const running = useRef(false)
  const ready = title.trim() !== ''

  async function make() {
    if (running.current || !ready) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      await onMake({ title: title.trim(), ...(purpose.trim() ? { purpose: purpose.trim() } : {}) })
    } catch (error) {
      setProblem(findingProblem(error))
      setBusy(false)
    } finally {
      running.current = false
    }
  }

  return (
    <SettingsDialog
      name="security-work-item"
      wide
      busy={busy}
      title={t('specs.security.workItem.make')}
      description={<p>{t('specs.security.workItem.everyoneReads')}</p>}
      onClose={onClose}
      onSubmit={() => void make()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('specs.project.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy || !ready} aria-disabled={busy || !ready} data-finding-make-item="">{busy ? t('specs.security.workItem.making') : t('specs.security.workItem.make')}</PrimaryButton>
        </>
      }
    >
      <TextField id={`${id}-title`} label={t('specs.security.workItem.titleLabel')} value={title} maxLength={TITLE_MAX} autoComplete="off" onChange={event => setTitle(event.target.value)} data-finding-item-title="" />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-purpose`} className="text-label-sm font-medium">{t('specs.security.workItem.purposeLabel')}</label>
        <textarea id={`${id}-purpose`} value={purpose} maxLength={PURPOSE_MAX} rows={3} onChange={event => setPurpose(event.target.value)} className="rounded-md border border-border bg-background p-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent" data-finding-item-purpose="" />
      </div>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
