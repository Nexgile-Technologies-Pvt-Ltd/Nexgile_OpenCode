/** An Owner or Admin gives themselves access to a project that is shut to them, or more than they have in it, with a reason (ORG-1). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_ACCESS_LIMITS as L, studioRightHolds, type StudioProjectRight } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { nameOf } from '../project/name'
import { FIELD, useStep, WordsField } from '../release/parts'
import { keepUnsent, useUnsentText } from '../unsent'
import { accessProblem, MAY, RIGHTS } from './access-words'
import { Refused } from './parts'

export interface LetInProps {
  client: StudioClient
  orgId: string
  project: { id: string; title: string }
  /** What they may do there already. */
  has?: StudioProjectRight
  onClose(): void
  /** Somebody else may have changed something. */
  onRefused(): void
  onDone(): void
}

export function LetIn({ client, orgId, project, has, onClose, onRefused, onDone }: LetInProps) {
  const { t } = useTranslation()
  const id = useId()
  const rights = RIGHTS.filter((right) => !has || !studioRightHolds(has, right))
  // whoever sees it already comes for what nobody else can do any more
  const [may, setMay] = useState<StudioProjectRight>(has ? 'manage' : 'look')
  const place = `let-in.${project.id}`
  const [reason, setReason] = useUnsentText(place)
  const [isMissing, setIsMissing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(onRefused, accessProblem)
  const send = () => {
    const why = nameOf(reason.replace(/\s+/gu, ' '))
    setIsMissing(why === '')
    if (why === '') return
    void run('letIn', async ({ isThere }) => {
      const body = { may, reason: why }
      await once(body, (idempotencyKey) => client.call('studio.access.letIn', { params: { orgId, projectId: project.id }, body }, { idempotencyKey }))
      keepUnsent(place, null)
      if (isThere()) onDone()
    })
  }
  const close = () => { keepUnsent(place, null); onClose() }
  return (
    <SettingsDialog
      name="studio-let-in" title={t(has ? 'studio.access.letIn.titleMore' : 'studio.access.letIn.title', { name: project.title })} description={<p>{t('studio.access.letIn.text')}</p>} wide busy={busy !== null} onClose={close} onSubmit={send}
      actions={<><SecondaryButton onClick={close} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t(has ? 'studio.access.letIn.buttonMore' : 'studio.access.letIn.button')}</PrimaryButton></>}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-may`} className="text-label-sm font-medium">{t('studio.access.letIn.may')}</label>
        <select id={`${id}-may`} value={may} disabled={busy !== null} onChange={(event) => setMay(event.target.value as StudioProjectRight)} className={`${FIELD} h-10`} data-let-in-may="">
          {rights.map((right) => <option key={right} value={right}>{t(MAY[right])}</option>)}
        </select>
      </div>
      <WordsField name="let-in" label={t('studio.access.letIn.reason')} hint={t('studio.access.letIn.reasonHint')} value={reason} maxLength={L.reason} isMissing={isMissing} disabled={busy !== null} onChange={(next) => { setReason(next); setIsMissing(false) }} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
