/** Something that others use is about to go: who uses it, and the question whether it goes anyway. */
import { useTranslation } from 'react-i18next'
import type { EditProblem } from '@nexgile/agent-spec/edit'
import { DangerButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'

/** The most places that are named. */
const MOST = 12

export function RemoveDialog({ title, problem, onClose, onRemove }: { title: string; problem: EditProblem; onClose(): void; onRemove(): void }) {
  const { t } = useTranslation()
  const places = [...new Map((problem.places ?? []).map(({ file, step }) => [`${file}\n${step?.id ?? ''}`, { file, step }])).values()]
  return (
    <SettingsDialog
      name="remove" title={t('studio.edit.remove.title', { title })} onClose={onClose} onSubmit={onClose} description={<p dir="auto" className="wrap-anywhere">{problem.message}</p>}
      actions={
        <>
          <DangerButton onClick={onRemove} data-remove-anyway="">{t('studio.edit.remove.anyway')}</DangerButton>
          <SecondaryButton type="submit">{t('studio.edit.remove.keep')}</SecondaryButton>
        </>
      }
    >
      <ul role="list" className="flex max-h-60 min-w-0 flex-col gap-1 overflow-auto text-label-sm" data-used-by={places.length}>
        {places.slice(0, MOST).map(({ file, step }) => (
          <li key={`${file}\n${step?.id ?? ''}`} className="min-w-0 wrap-anywhere">
            {step && <span dir="auto" className="block font-medium">{step.title || step.id}</span>}
            <span dir="ltr" className="block font-mono text-secondary">{file}</span>
          </li>
        ))}
        {places.length > MOST && <li>{t('studio.code.findings.more', { count: places.length - MOST })}</li>}
      </ul>
    </SettingsDialog>
  )
}
