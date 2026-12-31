/** Who can ask a database in a chat (WIS-4): everybody who has the right, or some of them. For the others it is not there, not even its name. */
import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Users } from 'lucide-react'
import { DATA_LIMITS, roleAllows, type DataConnection, type DataConnectionPatch, type Member } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { allMembers } from '../../settings/all-members'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ListSearch } from '../../settings/components/SettingsList'
import { nameProps } from '../../shell/display'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useAnswer } from '../use-answer'
import { useStep } from '../use-step'
import { NotRead, Refused } from './parts'
import { namesOf } from './words'

type Save = (body: Omit<DataConnectionPatch, 'expectedVersion'>) => Promise<void>
const ROWS = 50
const nameOf = ({ displayName, email }: Pick<Member, 'displayName' | 'email'>): string => displayName || email || ''
/** Whose role lets them ask. What an own role of the organisation opens is not in the list: the platform says no to somebody without the right. */
export const canAsk = ({ role, ownRoles, accountDeleted }: Pick<Member, 'role' | 'ownRoles' | 'accountDeleted'>): boolean => !accountDeleted && (roleAllows(role, 'data.ask') || (ownRoles?.length ?? 0) > 0)

export function PeopleCard({ connection, onSave }: { connection: DataConnection; onSave: Save }) {
  const { t } = useTranslation()
  const [isOpen, setOpen] = useState(false)
  const { audience, people } = connection
  return (
    <SettingsCard id="data-people" title={t('web.data.people.title')} icon={Users} subtitle={t('web.data.people.about')} toolbar={<SecondaryButton aria-haspopup="dialog" onClick={() => setOpen(true)} data-change-people="">{t('web.data.change')}</SecondaryButton>}>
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
  const [text, setText] = useState('')
  const [most, setMost] = useState(ROWS)
  const { busy, error, run, clear } = useStep()
  const members = useAnswer(orgId, async () => (await allMembers(orgId)).filter(canAsk))
  const words = text.trim().toLowerCase()
  const found = useMemo(() => (members.value ?? []).filter((member) => words === '' || `${nameOf(member)} ${member.email ?? ''}`.toLowerCase().includes(words)), [members.value, words])
  // somebody who is no member any more, or may not ask any more, is not in the list, and goes with the next save
  const people = members.value ? members.value.filter(({ userId }) => chosen.has(userId)).map(({ userId }) => userId) : [...chosen]
  const isTooMany = people.length > DATA_LIMITS.people
  const toggle = (person: string, is: boolean) => {
    clear()
    setChosen((last) => { const next = new Set(last); if (is) next.add(person); else next.delete(person); return next })
  }
  return (
    <SettingsDialog
      name="data-people" wide scrollBody busy={busy} title={t('web.data.people.dialog')} onClose={onClose}
      onSubmit={() => {
        if ((of === 'people' && !members.value) || isTooMany) return
        run(async () => { await onSave({ audience: { of, people: of === 'people' ? people : [] } }); onClose() })
      }}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy || isTooMany || (of === 'people' && !members.value)} data-save="">{t(busy ? 'web.data.form.saving' : 'web.data.form.save')}</PrimaryButton></>}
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
      {of === 'people' && (
        <div className="flex min-w-0 flex-col gap-2">
          {members.error !== null && <NotRead error={members.error} reading={members.reading} onRetry={members.again} />}
          {!members.value && members.error === null && <p role="status" className="text-label text-secondary">{t('web.data.reading')}</p>}
          {members.value && (
            <>
              <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                <p role="status" className="text-label-sm text-secondary">{t('web.data.people.chosen', { count: people.length, number: formatNumber(people.length) })}</p>
                {members.value.length > 8 && <ListSearch label={t('web.data.people.search')} value={text} onChange={(next) => { setText(next); setMost(ROWS) }} />}
              </div>
              <ul className="flex min-w-0 flex-col divide-y divide-border rounded-md border border-border">
                {found.slice(0, most).map((member) => (
                  <li key={member.userId}>
                    <label className="flex min-w-0 cursor-pointer items-start gap-2.5 px-3 py-2 text-label pointer-coarse:py-3" data-person={member.userId}>
                      <input type="checkbox" checked={chosen.has(member.userId)} disabled={busy} onChange={({ target }) => toggle(member.userId, target.checked)} className="mt-1 size-4 shrink-0 accent-accent-solid" />
                      <span className="flex min-w-0 flex-col"><span className="wrap-anywhere" {...nameProps(nameOf(member))} />{member.email && member.displayName && <span className="text-label-sm text-secondary wrap-anywhere">{member.email}</span>}</span>
                    </label>
                  </li>
                ))}
                {found.length === 0 && <li className="px-3 py-2 text-label-sm text-secondary">{t('web.data.people.noneFound')}</li>}
              </ul>
              {found.length > most && <SecondaryButton className="self-start" onClick={() => setMost((last) => last + ROWS)} data-more-people="">{t('web.data.more')}</SecondaryButton>}
              {isTooMany && <p role="alert" className="text-label-sm text-destructive">{t('web.data.people.tooMany', { max: formatNumber(DATA_LIMITS.people) })}</p>}
            </>
          )}
        </div>
      )}
      <Refused error={error} />
    </SettingsDialog>
  )
}
