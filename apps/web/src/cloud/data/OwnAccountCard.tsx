/** The account that whoever looks at this has in the database of their own (ACR-5), where each person asks with theirs. What is entered goes to the platform, is tried there, and never comes back. */
import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound } from 'lucide-react'
import { DATA_LIMITS, ownAccountFields, type DataConnection, type DataFormField } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { shortName } from '../../shell/display'
import { reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { useStep } from '../use-step'
import { fieldKey } from './ConnectDialog'
import { Refused } from './parts'
import { dataProblem } from './words'

/** Why an account was not taken: each has words of its own. */
const REFUSED: ReadonlySet<string> = new Set(['may_write', 'not_accepted', 'changed', 'not_own_account'])

export function OwnAccountCard({ connection, onChanged }: { connection: DataConnection; onChanged(connection: DataConnection): void }) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [isOpen, setOpen] = useState(false)
  const { busy, error, run } = useStep()
  const { myAccount: mine, id: connectionId } = connection
  return (
    <SettingsCard id="data-mine" title={t('web.data.mine.title')} subtitle={t('web.data.mine.about')} icon={KeyRound}>
      <p className="text-label wrap-anywhere" data-own-account={mine ? 'yes' : 'no'}>{mine ? t('web.data.mine.is', { account: mine.account ?? '', when: formatDateTime(mine.setAt) }) : t('web.data.mine.none')}</p>
      <Refused error={error} />
      <div className="flex min-w-0 flex-wrap gap-2">
        <SecondaryButton aria-haspopup="dialog" disabled={busy} onClick={() => setOpen(true)} data-enter-account="">{t(mine ? 'web.data.mine.change' : 'web.data.mine.enter')}</SecondaryButton>
        {mine && <SecondaryButton disabled={busy} onClick={() => run(async () => onChanged((await platform.call('data.deleteMyAccount', { params: { orgId, connectionId } })).connection))} data-remove-account="">{t('web.data.mine.remove')}</SecondaryButton>}
      </div>
      {isOpen && <AccountDialog connection={connection} onClose={() => setOpen(false)} onSaved={(saved) => { onChanged(saved); setOpen(false) }} />}
    </SettingsCard>
  )
}

function AccountDialog({ connection, onClose, onSaved }: { connection: DataConnection; onClose(): void; onSaved(connection: DataConnection): void }) {
  const { t } = useTranslation()
  const id = useId()
  const { orgId } = useCurrentOrg()
  const { system, accountWay, name, id: connectionId } = connection
  const fields = (accountWay && ownAccountFields(system, accountWay)) ?? []
  const [values, setValues] = useState<Readonly<Record<string, string>>>({})
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set())
  const { busy, error, run, clear } = useStep()
  const reason = reasonOf(error)
  const wrong = error === null ? {} : dataProblem(error).wrong ?? {}
  const save = () => {
    const empty = fields.filter((field) => field.isRequired && !values[field.name]?.trim()).map((field) => field.name)
    setMissing(new Set(empty))
    if (empty.length > 0) return document.getElementById(`${id}-${empty[0]!}`)?.focus()
    run(async () => {
      const secret = Object.fromEntries(Object.entries(values).filter(([, value]) => value !== '').map(([field, value]) => [field, field === 'user' ? value.trim() : value]))
      onSaved((await platform.call('data.putMyAccount', { params: { orgId, connectionId }, body: { secret } })).connection)
    })
  }
  const line = ({ name: field, type, isRequired }: DataFormField) => {
    const label = t(fieldKey(field))
    const key: string | undefined = missing.has(field) ? 'web.data.wrong.missing' : wrong[field]
    const problem = key === undefined ? null : t(key)
    const shared = {
      ...saidOf(`${id}-${field}`, false, problem), value: values[field] ?? '', disabled: busy, spellCheck: false, autoCapitalize: 'none', 'data-account-field': field,
      onChange: ({ target }: { target: { value: string } }) => { clear(); setMissing(new Set()); setValues((last) => ({ ...last, [field]: target.value })) },
    }
    return (
      <Labelled key={field} id={`${id}-${field}`} label={isRequired ? label : t('web.data.form.optional', { field: label })} problem={problem}>
        {type === 'long'
          ? <textarea {...shared} rows={4} autoComplete="off" maxLength={DATA_LIMITS.secretChars} className={`${FIELD} w-full py-1.5 font-mono`} />
          : <input {...shared} type={field === 'user' ? 'text' : 'password'} autoComplete={field === 'user' ? 'off' : 'new-password'} maxLength={2_000} className={`${FIELD} h-9 max-sm:h-11 w-full`} />}
      </Labelled>
    )
  }
  return (
    <SettingsDialog
      name="data-mine" scrollBody busy={busy} title={<span className="wrap-anywhere">{t('web.data.mine.dialog', { name: shortName(name, 60) })}</span>} description={<p>{t('web.data.mine.dialogAbout')}</p>} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.data.mine.saving' : 'web.data.mine.save')}</PrimaryButton></>}
    >
      {fields.map(line)}
      {reason !== undefined && REFUSED.has(reason) ? <p role="alert" className="text-label-sm text-destructive" data-account-refused={reason}>{t(`web.data.mine.refused.${reason}`)}</p> : <Refused error={error} />}
    </SettingsDialog>
  )
}
