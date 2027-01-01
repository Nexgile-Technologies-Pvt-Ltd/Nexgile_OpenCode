/** Agents raise the package in the repositories that are affected (SCN-4): what will happen, and what they should know. */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { CODE_FINDING_LIMITS as F, type PackageAnswer, type PackageHit, type RepairBatch } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../../format'
import { useOnce } from '../../../studio/once'
import { useUnsentText } from '../../../studio/unsent'
import { Labelled } from '../../Labelled'
import { useStep } from '../../use-step'
import { FIELD } from '../parts'
import { securityProblem } from '../problems'
import { Frame } from '../SayDialogs'
import type { SecurityClient } from '../use-findings'
import { hitName, namesOf } from './words'

export function RepairPackages({ client, orgId, question, answer, hits, onClose, onStarted, onOld }: {
  client: SecurityClient
  orgId: string
  question: string
  answer: PackageAnswer
  /** Null: all that are affected. */
  hits: readonly PackageHit[] | null
  onClose(): void
  onStarted(batch: RepairBatch): void
  onOld(): void
}) {
  const { t } = useTranslation()
  const id = useId()
  const [note, setNote] = useUnsentText(`security.packages.${question}`)
  const { busy, error, run } = useStep()
  const once = useOnce()
  const repositoryIds = hits && [...new Set(hits.map(({ repository }) => repository.id))]
  const count = repositoryIds?.length ?? answer.repairable
  const targets = [...new Set((hits ?? answer.items).filter(({ isAffected }) => isAffected === 'yes').map(({ name, fixedIn }) => (fixedIn ? `${written(name)} ${written(fixedIn)}` : null)))]
  const [raised, isOpen] = [targets.filter((one) => one !== null), targets.includes(null)]
  const start = () => run(async () => {
    const words = note.trim()
    const body = { q: question, ...(repositoryIds && { repositoryIds }), ...(words && { note: words }) }
    try {
      const batch = await once(body, (idempotencyKey) => client.call('security.packages.repair', { params: { orgId }, body }, { idempotencyKey }))
      setNote('')
      onStarted(batch)
    } catch (error) {
      if (securityProblem(error).isOld) onOld()
      throw error
    }
  })
  return (
    <Frame
      name="repair-packages" busy={busy} error={error} onClose={onClose} onSave={start} save={t('web.security.repair.start')}
      title={hits?.length === 1 ? t('web.security.repair.ofRow', { title: hitName(t, hits[0]!, namesOf(answer.items.map(({ repository }) => repository))) }) : t('web.security.packages.repair.title', { count, number: formatNumber(count) })}
      about={t('web.security.packages.repair.about', { count, number: formatNumber(count) })}
    >
      {raised.length > 0 && <p dir="auto" className="text-label-sm wrap-anywhere" data-raised-to="">{t('web.security.packages.repair.raised', { packages: raised.slice(0, 5).join(', ') })}</p>}
      {isOpen && <p className="text-label-sm" data-no-target="">{t('web.security.packages.repair.noTarget')}</p>}
      <Labelled id={`${id}-note`} label={t('web.security.repair.note')} hint={t('web.security.repair.noteHint')}>
        <textarea id={`${id}-note`} aria-describedby={`${id}-note-hint`} rows={3} dir="auto" maxLength={F.repairNote} value={note} readOnly={busy} onChange={({ target }) => setNote(target.value)} className={`${FIELD} w-full py-1.5`} data-repair-note="" />
      </Labelled>
    </Frame>
  )
}
