/** Who can ask a database in a chat (WIS-4): everybody who has the right, or some of them. For the others it is not there, not even its name. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react'
import type { DataConnection, DataConnectionPatch } from '@nexgile/platform-client'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useStep } from '../use-step'
import { Refused } from './parts'
import { isTooMany, PeopleChoice, stillThere, useAskers } from './PeopleChoice'
import { namesOf } from './words'

type Save = (body: Omit<DataConnectionPatch, 'expectedVersion'>) => Promise<void>

export function PeopleCard({ connection, onSave }: { connection: DataConnection; onSave: Save }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const { audience, people } = connection
  return (
    <SettingsCard id="data-people" title={t('web.data.people.title')} icon={Users} subtitle={t('web.data.people.about')} toolbar={<SecondaryButton aria-haspopup="dialog" onClick={() => setOpen(true)} data-change-people="" aria-label={t('web.data.changeOf', { what: t('web.data.people.title') })}>{t('web.data.change')}</SecondaryButton>}>
      <p className="text-label wrap-anywhere" data-audience={audience}>
        {audience === 'everyone' ? t('web.data.people.everyone') : people.length === 0 ? t('web.data.people.nobody') : namesOf(people.map(({ name }) => name ?? t('web.data.record.gone')), t)}
      </p>
      {isOpen && <PeopleDialog connection={connection} onClose={() => setOpen(false)} onSave={onSave} />}
    </SettingsCard>
  )
}

function PeopleDialog({ connection, onClose, onSave }: { connection: DataConnection; onClose(): void; onSave: Save }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const [of, setOf] = useState(connection.audience)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set(connection.people.flatMap(({ id: person }) => (person === null ? [] : [person]))))
  const { busy, error, run, clear } = useStep()
  const members = useAskers(orgId)
  const people = stillThere(members.value, chosen)
  return (
    <SettingsDialog
      name="data-people" wide scrollBody busy={busy} title={t('web.data.people.dialog')} onClose={onClose}
      onSubmit={() => {
        if ((of === 'people' && !members.value) || isTooMany(people)) return
        run(async () => { await onSave({ audience: { of, people: of === 'people' ? people : [] } }); onClose() })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || isTooMany(people) || (of === 'people' && !members.value)} data-save="">{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton></>}
    >
      <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
        <legend className="sr-only">{t('web.data.people.dialog')}</legend>
        {(['everyone', 'people'] as const).map((one) => (
          <label key={one} className="flex cursor-pointer items-start gap-2.5 py-1 text-label pointer-coarse:py-2.5">
            <input type="radio" name={`${id}-of`} checked={of === one} onChange={() => { clear(); setOf(one) }} className="mt-1 size-4 shrink-0 accent-accent-solid" data-audience-choice={one} />
            <span className="min-w-0">{t(`web.data.people.of.${one}`)}<span className="block text-label-sm text-secondary">{t(`web.data.people.hint.${one}`)}</span></span>
          </label>
        ))}
      </fieldset>
      {of === 'people' && <PeopleChoice members={members} chosen={chosen} busy={busy} onChosen={(next) => { clear(); setChosen(next) }} />}
      <Refused error={error} />
    </SettingsDialog>
  )
}
