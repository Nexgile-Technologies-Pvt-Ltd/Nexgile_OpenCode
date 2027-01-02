/**
 * The account that whoever looks at this has in the database of their own (ACR-5), where each person asks with theirs. What is entered goes to the platform, is tried there, and never comes back. At
 * Salesforce, ServiceNow and Dynamics nothing is entered: each person signs in on a page of the system, in a window of its own (ACR-8).
 */
import { KEY_FIELD } from '@nexgile/ui/key-field'
import { useCallback, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound } from 'lucide-react'
import { DATA_LIMITS, isDataApp, ownAccountBy, ownAccountFields, SOURCE_CALLBACK_PATH, type DataConnection, type DataFormField } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { ToldValue, ToldValues } from '../../settings/components/ToldValues'
import { shortName } from '../../shell/display'
import { reasonOf } from '../../shell/errors'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { SystemSignInButton, SystemSignInNotes } from '../../system-sign-in/SystemSignInParts'
import { useSystemSignIn } from '../../system-sign-in/use-system-sign-in'
import { Labelled, saidOf } from '../Labelled'
import { FIELD } from '../looks'
import { useStep } from '../use-step'
import { fieldKey } from './ConnectDialog'
import { Refused } from './parts'
import { dataProblem, systemTitle } from './words'

/** Why an account was not taken: each has words of its own. */
const REFUSED: ReadonlySet<string> = new Set(['may_write', 'not_accepted', 'changed', 'not_own_account'])

export interface OwnAccountCardProps {
  connection: DataConnection
  onChanged(connection: DataConnection): void
}
export function OwnAccountCard(props: OwnAccountCardProps) {
  const { system, accountWay } = props.connection
  return accountWay && ownAccountBy(system, accountWay) === 'page' ? <SignInCard {...props} /> : <AccountCard {...props} />
}

/** Each person signs in on a page of the system, which sends them back to the platform. */
function SignInCard({ connection, onChanged }: OwnAccountCardProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const { myAccount: mine, id: connectionId, may } = connection
  const system = systemTitle(connection)
  const params = { params: { orgId, connectionId } }
  const { busy, error, run } = useStep()
  const signing = useSystemSignIn({
    client: platform, orgId,
    onChanged: async () => onChanged((await platform.call('data.get', params)).connection),
    askAt: useCallback((id: string) => platform.call('data.beginMyAccount', { params: { orgId, connectionId: id } }), [orgId]),
  })
  const said = signing.of(connectionId)
  const state = mine === null ? 'none' : mine.isEnded ? 'ended' : 'done'
  const when = mine ? formatDateTime(mine.setAt) : ''
  const line = { none: t('web.data.mine.signIn.none', { system }), ended: t('web.data.mine.signIn.ended', { system }), done: mine?.account ? t('web.data.mine.signIn.as', { account: mine.account, when }) : t('web.data.mine.signIn.since', { when }) }[state]
  const begin = () => signing.signIn(connectionId, null)
  return (
    <SettingsCard id="data-mine" title={t('web.data.mine.signIn.title', { system })} subtitle={t('web.data.mine.signIn.about', { system })} icon={KeyRound}>
      <p className="text-label wrap-anywhere" data-own-account={state === 'done' ? 'yes' : state === 'ended' ? 'ended' : 'no'}>{line}</p>
      <Refused error={error} />
      <div className="flex min-w-0 flex-wrap gap-2">
        {state !== 'done' && <SystemSignInButton mine={state === 'ended' ? 'ended' : 'needed'} name={system} said={said} disabled={busy} onSignIn={begin} onSignOut={() => undefined} />}
        {mine && <SecondaryButton disabled={busy} onClick={() => run(async () => onChanged((await platform.call('data.deleteMyAccount', params)).connection))} data-remove-account="">{t(state === 'done' ? 'web.systemSignIn.signOut' : 'web.data.mine.remove')}</SecondaryButton>}
      </div>
      <SystemSignInNotes said={said} onStartOver={begin} endings={{ ok: t('web.data.mine.signIn.ok', { system }), denied: t('web.data.mine.signIn.denied', { system }), error: t('web.data.mine.signIn.error', { system }), forbidden: t('web.data.mine.signIn.forbidden') }} />
      {may.manage && (
        <section className="flex min-w-0 flex-col gap-1.5 text-label-sm" data-own-redirect="">
          <p className="text-secondary">{t('web.data.mine.signIn.redirectAbout', { system })}</p>
          <ToldValues><ToldValue name="redirect" label={t('web.data.mine.signIn.redirect')} value={`${window.location.origin}${SOURCE_CALLBACK_PATH}`} copy /></ToldValues>
        </section>
      )}
    </SettingsCard>
  )
}

function AccountCard({ connection, onChanged }: OwnAccountCardProps) {
  const { t } = useTranslation()
  const { orgId } = useCurrentOrg()
  const [isOpen, setOpen] = useState(false)
  const [isRemoving, setRemoving] = useState(false)
  const { myAccount: mine, id: connectionId } = connection
  const words = isDataApp(connection.system) ? { about: 'web.data.mine.aboutApp', none: 'web.data.mine.noneApp' } as const : { about: 'web.data.mine.about', none: 'web.data.mine.none' } as const
  return (
    <SettingsCard id="data-mine" title={t('web.data.mine.title')} subtitle={t(words.about)} icon={KeyRound}>
      <p className="text-label wrap-anywhere" data-own-account={mine ? 'yes' : 'no'}>{mine ? t('web.data.mine.is', { account: mine.account ?? '', when: formatDateTime(mine.setAt) }) : t(words.none)}</p>
      <div className="flex min-w-0 flex-wrap gap-2">
        <SecondaryButton aria-haspopup="dialog" onClick={() => setOpen(true)} data-enter-account="">{t(mine ? 'web.data.mine.change' : 'web.data.mine.enter')}</SecondaryButton>
        {mine && <SecondaryButton aria-haspopup="dialog" onClick={() => setRemoving(true)} data-remove-account="">{t('web.data.mine.remove')}</SecondaryButton>}
      </div>
      {isRemoving && mine && (
        // The password cannot be read back, so one press beside Change does not take it
        <ConfirmDialog
          name="remove-own-account"
          title={t('web.data.mine.removeAsk')}
          description={t('web.data.mine.removeText', { account: mine.account ?? '' })}
          confirmLabel={t('web.data.mine.remove')}
          busyLabel={t('web.data.mine.remove')}
          danger
          describe={dataProblem}
          onConfirm={async () => {
            const { connection: now } = await platform.call('data.deleteMyAccount', { params: { orgId, connectionId } })
            setRemoving(false)
            onChanged(now)
          }}
          onClose={() => setRemoving(false)}
        />
      )}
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
          ? <textarea {...shared} rows={4} data-is-secret="" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={DATA_LIMITS.secretChars} className={`${FIELD} w-full py-1.5 font-mono`} />
          : <input {...shared} type={field === 'user' ? 'text' : 'password'} autoComplete="off" spellCheck={false} {...(field !== 'user' && KEY_FIELD)} maxLength={2_000} className={`${FIELD} h-9 max-sm:h-11 w-full`} />}
      </Labelled>
    )
  }
  return (
    <SettingsDialog
      name="data-mine" scrollBody busy={busy} title={<span className="wrap-anywhere">{t('web.data.mine.dialog', { name: shortName(name, 60) })}</span>} description={<p>{t(isDataApp(system) ? 'web.data.mine.dialogAboutApp' : 'web.data.mine.dialogAbout')}</p>} onClose={onClose} onSubmit={save}
      actions={<><SecondaryButton onClick={onClose} disabled={busy}>{t('cloud.common.cancel')}</SecondaryButton><PrimaryButton type="submit" disabled={busy} data-save="">{t(busy ? 'web.data.mine.saving' : 'web.data.mine.save')}</PrimaryButton></>}
    >
      {fields.map(line)}
      {reason !== undefined && REFUSED.has(reason) ? <p role="alert" className="text-label-sm text-destructive" data-account-refused={reason}>{t(`web.data.mine.refused.${reason}`)}</p> : <Refused error={error} />}
    </SettingsDialog>
  )
}
