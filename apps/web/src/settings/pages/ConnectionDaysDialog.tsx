/**
 * TRC-4: which columns of SharePoint's libraries say from which and until which day a file holds. A person types their internal
 * names, which the address of a column's settings shows. After a change every library is listed again; until then the card
 * says that no file has a day from them.
 */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KnowledgeConnectionValidityBody, type KnowledgeConnection, type KnowledgeValidityColumns } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsDialog } from '../components/SettingsDialog'
import { saveSettings } from '../merge-settings'
import { reportSettingsProblem } from '../settings-crash'
import { connectionProblem, familyOf, type ConnectionProblem } from './connection-model'

const FIELD_KEYS = { from: 'web.settings.connections.days.from', to: 'web.settings.connections.days.to' } as const

/** Systems whose files have columns of their own. */
export const hasColumns = (kind: KnowledgeConnection['kind']): boolean => familyOf(kind) === 'sharepoint'

/** What is saved: both names, or null when both fields are empty. `fault`: the field that is no name of a column, or the same one twice. */
export function columnsOf(from: string, to: string): { body: KnowledgeConnectionValidityBody } | { fault: 'from' | 'to' | 'same' } {
  const columns = { from: from.trim() || null, to: to.trim() || null }
  if (columns.from === null && columns.to === null) return { body: { columns: null } }
  const parsed = KnowledgeConnectionValidityBody.safeParse({ columns })
  if (parsed.success) return { body: parsed.data }
  if (columns.from !== null && columns.from.toLowerCase() === columns.to?.toLowerCase()) return { fault: 'same' }
  return { fault: parsed.error.issues.some((i) => i.path.includes('from')) ? 'from' : 'to' }
}

/** No column at all is null. */
const orNone = (columns: KnowledgeValidityColumns) => (columns.from || columns.to ? { from: columns.from ?? null, to: columns.to ?? null } : null)

export function ConnectionDaysDialog({ connection, onSaved, onClose }: { connection: KnowledgeConnection; onSaved(connection: KnowledgeConnection): void; onClose(): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const id = useId()
  const [before] = useState({ from: connection.validityColumns?.from ?? null, to: connection.validityColumns?.to ?? null })
  const [from, setFrom] = useState(connection.validityColumns?.from ?? '')
  const [to, setTo] = useState(connection.validityColumns?.to ?? '')
  const [asked, setAsked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ConnectionProblem | null>(null)
  const now = columnsOf(from, to)
  const fault = asked && 'fault' in now ? now.fault : null

  const save = async () => {
    setAsked(true)
    if (busy) return
    if ('fault' in now) {
      document.getElementById(`${id}-${now.fault === 'from' ? 'from' : 'to'}`)?.focus()
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const { from: first = null, to: last = null } = now.body.columns ?? {}
      const saved = await saveSettings({ from: first, to: last }, before, (next, expected) =>
        platform.call('specs.knowledgeConnections.validity.set', { params: { orgId, connectionId: connection.id }, body: { columns: orNone(next), expected: orNone(expected) } }),
      )
      onSaved(saved.connection)
    } catch (error) {
      const found = connectionProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
      if (!found.silent) setProblem(found)
      setBusy(false)
    }
  }
  const field = (name: 'from' | 'to', value: string, set: (value: string) => void) => {
    const wrong = fault === name || (fault === 'same' && name === 'to')
    return (
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-${name}`} className="text-label-sm font-medium">{t(FIELD_KEYS[name])}</label>
        <input
          id={`${id}-${name}`}
          value={value}
          disabled={busy}
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          aria-invalid={wrong || undefined}
          aria-describedby={wrong ? `${id}-${name}-wrong` : undefined}
          onChange={(event) => set(event.target.value)}
          className={`h-9 min-w-0 rounded-md border bg-background px-3 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent ${wrong ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          data-connection-days-field={name}
        />
        {wrong && <p id={`${id}-${name}-wrong`} role="alert" className="text-label-sm text-destructive">{t(fault === 'same' ? 'web.settings.connections.days.same' : 'web.settings.connections.days.noName')}</p>}
      </div>
    )
  }
  return (
    <SettingsDialog
      name="connection-days"
      title={t('web.settings.connections.days.title', { name: connection.name })}
      description={<p>{t('web.settings.connections.days.help')}</p>}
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
        {field('from', from, setFrom)}
        {field('to', to, setTo)}
        <p className="text-label-sm text-secondary">{t('web.settings.connections.days.hint')}</p>
        <ProblemNotice problem={problem} />
      </div>
    </SettingsDialog>
  )
}
