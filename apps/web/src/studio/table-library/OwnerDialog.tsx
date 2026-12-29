/** Who answers for a table of the library (FLW-4): a person of the organisation, a role, or nobody. */
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioDecisionTable, StudioDecisionTableInfo } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { OwnerFields, ownerInput, useOrgPeople, type OwnerDraft } from '../agents/register/dialogs'
import type { StudioClient } from '../home-store'
import { useStep } from '../release/parts'
import { libraryProblem } from './library-words'
import { Refused } from './parts'

export function OwnerDialog({ client, table, onClose, onDone }: { client: StudioClient; table: StudioDecisionTableInfo; onClose(): void; onDone(next: StudioDecisionTable): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const people = useOrgPeople(client, orgId)
  const { owner } = table
  const [draft, setDraft] = useState<OwnerDraft>(() => ({
    kind: owner === null ? 'nobody' : 'role' in owner ? 'role' : 'person', role: owner !== null && 'role' in owner ? owner.role : '',
    person: owner !== null && 'person' in owner ? { userId: owner.person.id, displayName: owner.person.name, email: null } : null,
  }))
  const [isMissing, setMissing] = useState(false)
  const { busy, error, run } = useStep(undefined, libraryProblem)
  const send = () => {
    const said = ownerInput(draft)
    setMissing(said === undefined)
    if (said === undefined) return
    void run('owner', async () => onDone(await client.call('studio.decisionTables.change', { params: { orgId, tableId: table.id }, body: { owner: said === null ? null : said.kind === 'person' ? { personId: said.id } : { role: said.name } } })))
  }
  return (
    <SettingsDialog
      name="table-owner" title={t('studio.tableLibrary.owner.title', { name: written(table.title) })} wide busy={busy !== null} onClose={onClose} onSubmit={send}
      actions={<><SecondaryButton onClick={onClose} disabled={busy !== null}>{t('common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy !== null} data-owner-save="">{t('common.save')}</PrimaryButton></>}
    >
      <OwnerFields people={people} value={draft} roles={[]} isMissing={isMissing} disabled={busy !== null} onChange={(next) => { setDraft(next); setMissing(false) }} />
      <Refused error={error} />
    </SettingsDialog>
  )
}
