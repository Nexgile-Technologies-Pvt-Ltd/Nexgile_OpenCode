/**
 * TRC-5: which column of SharePoint's libraries names who keeps a file. A person types its internal name, as with the columns
 * that hold dates (ConnectionDaysDialog.tsx). Files that the column names nobody for, and all files without a column, are
 * the site's team's.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KnowledgeConnectionOwnerBody, type KnowledgeConnection } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { reportSettingsProblem } from '../settings-crash'
import { connectionProblem, type ConnectionProblem } from './connection-model'

export function ConnectionOwnerDialog({ connection, onSaved, onClose }: { connection: KnowledgeConnection; onSaved(connection: KnowledgeConnection): void; onClose(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [column, setColumn] = useState(connection.ownerColumn ?? '')
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const body = KnowledgeConnectionOwnerBody.safeParse({ column: column.trim() || null })
  const wrong = asked && !body.success

  const save = async () => {
    setAsked(true)
    if (busy) return
    if (!body.success) {
      document.getElementById(`${id}-column`)?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      onSaved((await platform.call('specs.knowledgeConnections.owner.set', { params: { orgId, connectionId: connection.id }, body: body.data })).connection)
    } catch (error) {
      const found = connectionProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
      if (!found.silent) setProblem(found)
      setBusy(false)
    }
  }
  return (
    <SettingsDialog
      name="connection-owner"
      title={t('web.settings.connections.owner.title', { name: connection.name })}
      description={<p>{t('web.settings.connections.owner.help')}</p>}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void save()}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy}>{t(busy ? 'web.settings.connections.saving' : 'web.settings.connections.save')}</PrimaryButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-column`} className="text-label-sm font-medium">{t('web.settings.connections.owner.column')}</label>
          <input
            id={`${id}-column`}
            value={column}
            disabled={busy}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={wrong || undefined}
            aria-describedby={wrong ? `${id}-hint ${id}-wrong` : `${id}-hint`}
            onChange={(event) => setColumn(event.target.value)}
            className={`h-9 min-w-0 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${wrong ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
            data-connection-owner-field=""
          />
          {wrong && <p id={`${id}-wrong`} role="alert" className="text-label-sm text-destructive">{t('web.settings.connections.days.noName')}</p>}
        </div>
        <p id={`${id}-hint`} className="text-label-sm text-secondary">{t('web.settings.connections.owner.hint')}</p>
        <ProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}
