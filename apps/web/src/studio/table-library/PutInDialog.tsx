/** A table of a project goes into the library of the organisation, or becomes the next version there (FLW-4). */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { STUDIO_PROJECT_LIMITS, type StudioDecisionTable, type StudioDecisionTableInfo } from '@nexgile/platform-client'
import { written } from '@nexgile/agent-spec/signs'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { FIELD, LABEL, useStep } from '../release/parts'
import { useSeen } from '../seen'
import { useUnsentText } from '../unsent'
import { libraryProblem } from './library-words'
import { Refused } from './parts'

export interface PutInDialogProps {
  client: StudioClient
  projectId: string
  /** The version of the project that the person sees. */
  base: number
  rule: { id: string; title: string }
  /** The table of the library that gets the next version. Null: it is new there. */
  table: StudioDecisionTableInfo | null
  onClose(): void
  /** Reads the library again. */
  onRefused(): void
  onDone(table: StudioDecisionTable): void
}

export function PutInDialog({ client, projectId, base, rule, table: newest, onClose, onRefused, onDone }: PutInDialogProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [note, setNote] = useUnsentText(`table-library.put.${projectId}.${rule.id}`)
  const once = useOnce()
  const [table, orTold] = useSeen(newest, (one) => one?.newest)
  const { busy, error, run } = useStep(onRefused, libraryProblem)
  const send = () => void run('put', async () => {
    const said = { projectId, rule: rule.id, base, note: note.trim() }
    const made = table === null
      ? await once(said, (idempotencyKey) => client.call('studio.decisionTables.create', { params: { orgId }, body: said }, { idempotencyKey }))
      : await orTold(once({ ...said, table: table.id, from: table.newest }, (idempotencyKey) => client.call('studio.decisionTables.write', { params: { orgId, tableId: table.id }, body: { ...said, from: table.newest } }, { idempotencyKey })))
    setNote('')
    onDone(made)
  })
  const version = formatNumber((table?.newest ?? 0) + 1)
  return (
    <SettingsDialog
      name="put-table" title={table === null ? t('studio.tableLibrary.put.title', { name: written(rule.title) }) : t('studio.tableLibrary.put.titleNext', { name: written(rule.title), version })} wide busy={busy !== null} onClose={onClose} onSubmit={send}
      description={<p>{t(table === null ? 'studio.tableLibrary.put.about' : 'studio.tableLibrary.put.aboutNext')}</p>}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-put-table="">{t(busy !== null ? 'studio.tableLibrary.put.putting' : 'studio.tableLibrary.put.button')}</PrimaryButton></>}
    >
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor={`${id}-note`} className={LABEL}>{t(table === null ? 'studio.tableLibrary.put.note' : 'studio.tableLibrary.put.noteNext')}</label>
        <textarea id={`${id}-note`} rows={3} dir="auto" value={note} maxLength={STUDIO_PROJECT_LIMITS.message} disabled={busy !== null} aria-describedby={`${id}-hint`} onChange={({ target }) => setNote(target.value)} className={`${FIELD} w-full py-1.5`} data-put-note="" />
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('studio.tableLibrary.put.hint')}</p>
      </div>
      {table !== null && table.waiting !== null && <p className="text-label-sm" data-put-overtakes={table.waiting}>{t('studio.tableLibrary.put.overtakes', { version: formatNumber(table.waiting) })}</p>}
      <Refused error={error} />
    </SettingsDialog>
  )
}
