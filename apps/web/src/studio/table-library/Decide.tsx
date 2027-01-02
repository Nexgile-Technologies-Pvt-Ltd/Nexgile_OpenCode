/** Who approves a version of a table of the library, and what they or somebody else decided (FLW-4). */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import { STUDIO_DECISION_TABLE_LIMITS, type StudioDecisionTable, type StudioDecisionTableAt } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useKnownSession } from '../../shell/session'
import { SaidHere } from '../changes/parts'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { textOf } from '../project/name'
import { useStep, WordsField } from '../release/parts'
import { useUnsentText } from '../unsent'
import { libraryProblem } from './library-words'
import { Part, Refused } from './parts'

export interface DecideProps {
  client: StudioClient
  tableId: string
  shown: StudioDecisionTableAt
  /** Null: somebody else was faster, so it is read again. */
  onDecided(next: StudioDecisionTable | null): void
}

export function Decide({ client, tableId, shown, onDecided }: DecideProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const once = useOnce()
  const [isRefusing, setIsRefusing] = useState(false)
  const { busy, error, run } = useStep(() => onDecided(null), libraryProblem)
  const userId = useKnownSession().session?.user.id
  const { version, mayDecide, state, reason, writtenBy, decidedBy, decidedAt } = shown
  const params = { orgId, tableId, version }
  const approve = () => void run('approve', async () => {
    const body = { decision: 'approve' as const }
    onDecided(await once({ ...params, ...body }, (idempotencyKey) => client.call('studio.decisionTables.decide', { params, body }, { idempotencyKey })))
  })
  const decided = { name: decidedBy?.name || t('studio.changes.maker.nobody'), time: decidedAt === null ? '' : formatDateTime(decidedAt) }
  const words = mayDecide === 'yes' ? null
    : mayDecide === 'own_work' ? t('studio.tableLibrary.decide.ownWork') : mayDecide === 'no_right' ? t('studio.tableLibrary.decide.noRight') : mayDecide === 'overtaken' ? t('studio.tableLibrary.decide.overtaken')
    : t(state === 'refused' ? 'studio.tableLibrary.decide.refusedBy' : 'studio.tableLibrary.decide.approvedBy', decided)
  return (
    <Part name="decide" title={t('studio.tableLibrary.decide.title')}>
      <div className="flex min-w-0 flex-col gap-3" data-library-decide={mayDecide}>
        <SaidHere isResult>{words !== null && <p className="text-label-sm text-secondary" data-library-decided="">{words}</p>}</SaidHere>
        {reason !== '' && <blockquote dir="auto" className="border-s-2 border-border ps-3 text-label-sm whitespace-pre-line wrap-anywhere" data-library-reason="">{written(reason)}</blockquote>}
        <Refused error={error} />
        {mayDecide === 'yes' && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
            <PrimaryButton onClick={approve} disabled={busy !== null} aria-describedby={`${id}-who`} data-library-approve="">{t('studio.tableLibrary.decide.approve', { version: formatNumber(version) })}</PrimaryButton>
            <SecondaryButton onClick={() => setIsRefusing(true)} disabled={busy !== null} data-library-refuse="">{t('studio.tableLibrary.decide.refuse')}</SecondaryButton>
            <p id={`${id}-who`} className="text-label-sm text-secondary">{t(writtenBy !== null && writtenBy.id === userId ? 'studio.tableLibrary.decide.alone' : 'studio.tableLibrary.decide.somebodyElse')}</p>
          </div>
        )}
      </div>
      {isRefusing && <RefuseDialog client={client} params={params} onClose={() => setIsRefusing(false)} onDone={(next) => { setIsRefusing(false); onDecided(next) }} />}
    </Part>
  )
}

function RefuseDialog({ client, params, onClose, onDone }: { client: StudioClient; params: { orgId: string; tableId: string; version: number }; onClose(): void; onDone(next: StudioDecisionTable): void }) {
  const { t } = useTranslation()
  const [reason, setReason] = useUnsentText(`table-library.refuse.${params.tableId}.${params.version}`)
  const [isMissing, setIsMissing] = useState(false)
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, libraryProblem)
  const refuse = () => {
    // one line, as the service keeps it
    const said = textOf(reason).replace(/\s+/g, ' ')
    setIsMissing(said === '')
    if (said === '') return
    const body = { decision: 'refuse' as const, reason: said }
    void run('refuse', async () => {
      const next = await once({ ...params, ...body }, (idempotencyKey) => client.call('studio.decisionTables.decide', { params, body }, { idempotencyKey }))
      setReason('')
      onDone(next)
    })
  }
  return (
    <SettingsDialog
      name="refuse-table" title={t('studio.tableLibrary.refuse.title', { version: formatNumber(params.version) })} wide busy={busy !== null} onClose={onClose} onSubmit={refuse}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null}>{t('studio.tableLibrary.refuse.button')}</PrimaryButton></>}
    >
      <WordsField name="table-reason" label={t('studio.tableLibrary.refuse.reason')} hint={t('studio.tableLibrary.refuse.hint')} value={reason} maxLength={STUDIO_DECISION_TABLE_LIMITS.reason} isMissing={isMissing} disabled={busy !== null} onChange={(text) => { setReason(text); setIsMissing(false) }} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
