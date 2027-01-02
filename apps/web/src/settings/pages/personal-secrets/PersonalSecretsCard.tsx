/**
 * What an organisation says to secrets of one person, and who has which (CTL-8, docs/cloud/personal-secrets.md), on the page Secrets: whether there may be
 * any, which names, whose value counts, and a list with names, owners and age. No value and no part of one comes to this page.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { afterComposing } from '@nexgile/ui/after-composing'
import { useTranslation } from 'react-i18next'
import { UserLock, UsersRound } from 'lucide-react'
import type { PersonalSecretList, PersonalSecretOfPerson, PersonalSecretRules } from '@nexgile/platform-client'
import { formatDate, formatNumber, formatRelative } from '../../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../../pages/page-parts'
import { platform } from '../../../shell/platform'
import { isChangedMeanwhile, lastDayOf, THUMB } from '../../../account/own-secrets/model'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { SettingsGuide } from '../../components/SettingsGuide'
import { Choice } from '../../components/form-fields'
import { LoadFailed } from '../../components/LoadFailed'
import { ProblemNotice } from '../../components/ProblemNotice'
import { SecretName, withBreaks } from '../../components/SecretName'
import { SettingsCard } from '../../components/SettingsCard'
import { ListCount, ListEmpty, ListSearch } from '../../components/SettingsList'
import { SettingsTableSkeleton } from '../../components/SettingsLoading'
import { SettingsSwitch } from '../../components/SettingsSwitch'
import { SettingsTable, type SettingsColumn } from '../../components/SettingsTable'
import { useLoaded } from '../../components/use-loaded'
import { usePagedList, useSaidBeside } from '../../components/use-paged-list'
import { useSettled } from '../../components/use-settled'
import { keepEdits } from '../../keep-edits'
import { reportSettingsProblem } from '../../settings-crash'
import { settingsProblem, type SettingsProblem } from '../../settings-errors'
import { bodyOf, formOf, isSame, namesFault, stateKey, type RulesForm } from './model'
import { useDrawnEachMinute } from '../../../shell/use-now'

const SEARCH_MS = 250
/** A pattern for names, the same in every language. */
const EXAMPLE = 'DEV_*'

export function PersonalSecretsCards({ orgId, mayChange }: { orgId: string; mayChange: boolean }) {
  const { state, reload, set } = useLoaded<PersonalSecretRules>(`personal-secret-rules:${orgId}`, () => platform.call('personalSecrets.rules', { params: { orgId } }))
  const { t } = useTranslation()
  const id = useId()
  return (
    <>
      <div className="min-w-0" data-personal-secret-rules={state.status}>
        <SettingsCard id={`${id}-title`} icon={UserLock} title={t('web.settings.ownSecrets.title')} subtitle={<>{t('web.settings.ownSecrets.intro')} <SettingsGuide guide="company-control" section="secrets-of-your-own" /></>}>
          {state.status === 'loading' && <SettingsTableSkeleton />}
          {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="personal-secret-rules" />}
          {state.status === 'ready' && <Rules orgId={orgId} rules={state.data} mayChange={mayChange} onRules={set} />}
        </SettingsCard>
      </div>
      <WhoHasWhich orgId={orgId} mayChange={mayChange} rulesVersion={state.status === 'ready' ? state.data.version : 0} />
    </>
  )
}

function Rules({ orgId, rules, mayChange, onRules }: { orgId: string; rules: PersonalSecretRules; mayChange: boolean; onRules(rules: PersonalSecretRules): void }) {
  const { t, i18n } = useTranslation()
  const id = useId()
  const [form, setForm] = useState<RulesForm>(() => formOf(rules))
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState<'saved' | 'changedMeanwhile' | null>(null)
  const [problem, setProblem] = useState<SettingsProblem | null>(null)
  const running = useRef(false)
  const fault = namesFault(form.names)
  const change = (next: Partial<RulesForm>) => {
    setSaid(null)
    setProblem(null)
    setForm((form) => ({ ...form, ...next }))
  }

  async function save() {
    if (running.current || fault) return
    running.current = true
    setBusy(true)
    setSaid(null)
    setProblem(null)
    try {
      const saved = await platform.call('personalSecrets.setRules', { params: { orgId }, body: bodyOf(form, rules.version) })
      onRules(saved)
      setForm(formOf(saved))
      setSaid('saved')
    } catch (error) {
      if (isChangedMeanwhile(error)) {
        // what somebody else saved, with what this person changed done again
        const theirs = await platform.call('personalSecrets.rules', { params: { orgId } }).catch(() => null)
        if (theirs) {
          setForm(keepEdits(form, formOf(rules), formOf(theirs)))
          onRules(theirs)
        }
        setSaid('changedMeanwhile')
      } else {
        const found = settingsProblem(error)
        if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'secrets')
        setProblem(found)
      }
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  const isLocked = !mayChange || isBusy
  const day = rules.updatedAt && formatDate(rules.updatedAt, { locale: i18n.language || 'en' })
  return (
    <form className="flex min-w-0 flex-col gap-5" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <label className="flex cursor-pointer items-start justify-between gap-4 text-label-sm">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span id={`${id}-allow`} className="font-medium">{t('web.settings.ownSecrets.allow')}</span>
          <span id={`${id}-allow-hint`} className="text-secondary">{t('web.settings.ownSecrets.allowHint')}</span>
        </span>
        <SettingsSwitch checked={form.allowed} disabled={isLocked} aria-labelledby={`${id}-allow`} aria-describedby={`${id}-allow-hint`} onChange={(event) => change({ allowed: event.target.checked })} data-personal-secrets-allow="" />
      </label>
      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-names`} className="text-label-sm font-medium">{t('web.settings.ownSecrets.names')}</label>
        <textarea
          id={`${id}-names`} rows={3} value={form.names} disabled={isLocked || !form.allowed} dir="ltr" autoComplete="off" spellCheck={false} autoCapitalize="characters" placeholder={EXAMPLE}
          aria-invalid={fault ? true : undefined} aria-describedby={`${id}-names-hint${fault ? ` ${id}-names-fault` : ''}`} data-personal-secrets-names=""
          className={`w-full min-w-0 max-w-xl rounded-md border bg-background px-3 py-2 font-mono text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 ${fault ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
          {...afterComposing((names) => change({ names }), (typed) => typed.toUpperCase())}
        />
        <p id={`${id}-names-hint`} className="text-label-sm text-secondary">{t('web.settings.ownSecrets.namesHint')}</p>
        {fault && <p id={`${id}-names-fault`} role="alert" className="text-label-sm text-destructive" data-personal-secrets-fault="">{t(fault.key, fault.values)}</p>}
      </div>
      <Choice
        legend={t('web.settings.ownSecrets.wins')} name="personal-secrets-wins" value={form.wins} busy={isLocked || !form.allowed} onPick={(wins) => change({ wins })}
        options={[
          { value: 'person', label: t('web.settings.ownSecrets.winsPerson'), hint: t('web.settings.ownSecrets.winsPersonHint') },
          { value: 'organization', label: t('web.settings.ownSecrets.winsOrganisation'), hint: t('web.settings.ownSecrets.winsOrganisationHint') },
        ]}
      />
      {said && <Notice tone="info"><span data-personal-secrets-said={said}>{t(said === 'saved' ? 'web.settings.ownSecrets.saved' : 'web.settings.ownSecrets.changedMeanwhile')}</span></Notice>}
      <ProblemNotice problem={problem} inline />
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <p className="text-label-sm text-secondary">{day && (rules.updatedBy ? t('web.settings.ownSecrets.changedBy', { name: rules.updatedBy.name, day }) : t('web.settings.ownSecrets.changedOn', { day }))}</p>
        {mayChange && <PrimaryButton type="submit" className={THUMB} disabled={isBusy || fault !== null || isSame(form, rules)} data-personal-secrets-save="">{t(isBusy ? 'web.settings.network.saving' : 'web.settings.network.save')}</PrimaryButton>}
      </div>
    </form>
  )
}

function WhoHasWhich({ orgId, mayChange, rulesVersion }: { orgId: string; mayChange: boolean; rulesVersion: number }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState('')
  const words = useSettled(typed.trim().slice(0, 200), SEARCH_MS)
  // whether each one counts is said by the rules: other rules, another list
  const [rows, list] = usePagedList<PersonalSecretOfPerson, PersonalSecretList>(
    JSON.stringify([orgId, words, rulesVersion]),
    (cursor) => platform.call('personalSecrets.list', { params: { orgId }, query: { limit: 50, ...(words ? { q: words } : {}), ...(cursor ? { cursor } : {}) } }),
  )
  const total = useSaidBeside(rows)?.total ?? 0
  const [ending, setEnding] = useState<PersonalSecretOfPerson | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const end = useRef(setEnding)

  const columns = useMemo<SettingsColumn<PersonalSecretOfPerson>[]>(() => [
    {
      key: 'name',
      header: t('web.settings.secrets.name'),
      className: 'align-top',
      cell: (one) => {
        const state = stateKey(one.state)
        return (
          <span className="flex min-w-0 flex-col gap-0.5" data-personal-secret={one.name} data-state={one.state}>
            <SecretName name={one.name} className="font-medium" />
            {state && <span className="text-destructive">{t(state)}</span>}
            <span className="flex min-w-0 flex-col gap-0.5 @lg:hidden"><Whose person={one.person} /><span className="text-secondary"><Age one={one} /></span></span>
          </span>
        )
      },
    },
    {
      key: 'person',
      header: t('web.settings.ownSecrets.person'),
      wideOnly: 'small-table',
      className: 'align-top',
      cell: ({ person }) => <span className="flex min-w-0 flex-col gap-0.5"><Whose person={person} /></span>,
    },
    { key: 'for', header: t('web.ownSecrets.for'), wideOnly: 'table', className: 'align-top', cell: (one) => (one.everywhere ? t('web.ownSecrets.everywhere') : t('web.settings.ownSecrets.some', { count: one.workspaces + one.repositories, number: formatNumber(one.workspaces + one.repositories) })) },
    { key: 'age', header: t('web.settings.ownSecrets.age'), wideOnly: 'small-table', className: 'align-top', cell: (one) => <Age one={one} /> },
    { key: 'used', header: t('web.settings.ownSecrets.used'), wideOnly: 'table', className: 'align-top', cell: (one) => (one.lastUsedAt ? <Day at={one.lastUsedAt} /> : <span className="text-secondary">{t('web.settings.secrets.never')}</span>) },
    { key: 'ends', header: t('web.ownSecrets.ends'), wideOnly: 'table', className: 'align-top', cell: (one) => (one.endsAt ? <Day at={lastDayOf(one.endsAt).toISOString()} /> : <span className="text-secondary">{t('web.settings.secrets.never')}</span>) },
    ...(mayChange ? [{
      key: 'do',
      header: <span className="sr-only">{t('web.settings.secrets.columnActions')}</span>,
      className: 'align-top text-end',
      cell: (one: PersonalSecretOfPerson) => (
        <SecondaryButton className={`!text-destructive hover:!bg-destructive-tint ${THUMB}`} onClick={() => end.current(one)} aria-label={t('web.settings.ownSecrets.endOf', { name: one.name, person: one.person.name || one.person.email })} data-personal-secret-end={one.id}>{t('web.settings.ownSecrets.end')}</SecondaryButton>
      ),
    }] : []),
  ], [t, mayChange])

  return (
    <div className="min-w-0" data-personal-secrets={rows.status} data-personal-secrets-total={total}>
      <SettingsCard
        id={`${id}-title`}
        icon={UsersRound}
        title={<>{t('web.settings.ownSecrets.listTitle')}{rows.status === 'ready' && total > 0 && <ListCount count={total} />}</>}
        toolbar={typed || total > 0 ? <ListSearch label={t('web.settings.ownSecrets.search')} value={typed} onChange={setTyped} /> : undefined}
      >
        {notice && <Notice tone="info">{notice}</Notice>}
        <SettingsTable
          name="personal-secrets"
          className="@container"
          caption={t('web.settings.ownSecrets.listTitle')}
          columns={columns}
          snapshot={rows}
          rowKey={(one: PersonalSecretOfPerson) => one.id}
          rowLabel={(one) => `${one.name}, ${one.person.name || one.person.email}`}
          emptyText={words ? t('web.settings.table.noMatch') : <ListEmpty icon={UsersRound} title={t('web.settings.ownSecrets.none')} />}
          onLoadMore={() => void list.loadMore()}
          onRetry={() => void (rows.items.length > 0 ? list.loadMore() : list.load())}
        />
      </SettingsCard>
      {ending && (
        <ConfirmDialog
          name="end-personal-secret"
          danger
          title={t('web.settings.ownSecrets.endTitle', { name: ending.name, person: ending.person.name || ending.person.email })}
          description={<p>{t('web.settings.ownSecrets.endBody', { person: ending.person.name || ending.person.email })}</p>}
          confirmLabel={t('web.settings.ownSecrets.endConfirm')}
          busyLabel={t('web.settings.ownSecrets.ending')}
          onClose={() => setEnding(null)}
          onConfirm={async () => {
            await platform.call('personalSecrets.end', { params: { orgId, secretId: ending.id } }).catch((error: unknown) => {
              // its person, or another administrator, was faster
              if (!settingsProblem(error).gone) throw error
            })
            setNotice(t('web.settings.ownSecrets.endedNotice', { name: ending.name, person: ending.person.name || ending.person.email }))
            setEnding(null)
            await list.refresh()
          }}
        />
      )}
    </div>
  )
}

function Whose({ person }: { person: PersonalSecretOfPerson['person'] }) {
  return <><bdi className="wrap-anywhere">{person.name || person.email}</bdi>{person.name && <span className="text-secondary wrap-anywhere">{withBreaks(person.email)}</span>}</>
}

function Day({ at }: { at: string }) {
  const { i18n } = useTranslation()
  return <time dateTime={at} className="whitespace-nowrap">{formatDate(at, { locale: i18n.language || 'en' })}</time>
}

/** How old the value is: that of a replaced one begins anew, and then the first day stands below. */
function Age({ one }: { one: PersonalSecretOfPerson }) {
  useDrawnEachMinute()
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      <time dateTime={one.updatedAt} title={formatDate(one.updatedAt, { locale })}>{formatRelative(one.updatedAt, undefined, { locale })}</time>
      {one.updatedAt !== one.createdAt && <span className="text-secondary">{t('web.settings.ownSecrets.ageOf', { when: formatDate(one.createdAt, { locale }) })}</span>}
    </span>
  )
}
