/**
 * The secrets of one's own (CTL-8, docs/cloud/personal-secrets.md), on Account, Secrets and beside the other things of one's own on Connected apps: name, for
 * which workspaces, until when, and what the organisation says to it. One space at a time, of those that have them. No value is ever shown.
 */
import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { MyPersonalSecrets, PersonalSecret } from '@nexgile/platform-client'
import { KeyRound, Plus } from 'lucide-react'
import { formatDate, formatList, formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { ConfirmDialog } from '../../settings/components/ConfirmDialog'
import { LoadFailed } from '../../settings/components/LoadFailed'
import { SecretName } from '../../settings/components/SecretName'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { ListEmpty } from '../../settings/components/SettingsList'
import { SettingsTableSkeleton } from '../../settings/components/SettingsLoading'
import { SettingsTable, type SettingsColumn } from '../../settings/components/SettingsTable'
import { useLoaded } from '../../settings/components/use-loaded'
import { settingsProblem } from '../../settings/settings-errors'
import { platform } from '../../shell/platform'
import { type Membership, useSession } from '../../shell/session'
import { spaceName } from '../../shell/spaces'
import { spaceWording } from '../../shell/space-wording'
import { keptForm, type KeptForm } from './kept-form'
import { lastDayOf, saidOf, THUMB } from './model'
import { OwnSecretDialog } from './OwnSecretDialog'

/** So many workspaces and repositories stand in a row; the rest is counted. */
const PLACES_SHOWN = 2

export function OwnSecretsCard({ spaces, chosen, onChoose }: { spaces: readonly Membership[]; chosen: Membership; onChoose(orgId: string): void }) {
  const { t } = useTranslation()
  const id = useId()
  const wording = spaceWording(chosen)
  const { state, reload, refresh, set } = useLoaded<MyPersonalSecrets>(`own-secrets:${chosen.orgId}`, () => platform.call('me.secrets.list', { params: { orgId: chosen.orgId } }))
  const userId = useSession().session?.user.id ?? ''
  const [dialog, setDialog] = useState<{ kind: 'edit' | 'delete'; one: PersonalSecret | null; kept?: KeptForm } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const add = useRef<HTMLButtonElement>(null)
  const mine = state.status === 'ready' ? state.data : null
  const isOff = mine !== null && !mine.rules.allowed
  const mayChange = mine !== null && mine.mayAdd && !isOff
  // Back after a sign-in that ended by itself, or a reload: the dialog that they were in is open again
  useEffect(() => {
    const kept = mayChange ? keptForm(userId, chosen.orgId) : null
    const one = kept?.of == null ? null : mine?.items.find((item) => item.name === kept.of)
    if (kept && one !== undefined) setDialog((open) => open ?? { kind: 'edit', one, kept })
    // once for each space, when its list is there
  }, [mayChange, userId, chosen.orgId])
  const isFull = mine !== null && mine.items.length >= mine.limit
  // the list may be read again while the dialog is open: what is changed is the one that is there now
  const one = dialog?.one ? (mine?.items.find((item) => item.id === dialog.one!.id) ?? dialog.one) : null
  const open = (kind: 'edit' | 'delete', one: PersonalSecret | null) => {
    setNotice(null)
    setDialog({ kind, one })
  }

  const columns: SettingsColumn<PersonalSecret>[] = [
    {
      key: 'name',
      header: t('web.settings.secrets.name'),
      className: 'align-top max-sm:w-[38%]',
      cell: (secret) => {
        const said = saidOf(secret)
        return (
          <span className="flex min-w-0 flex-col gap-0.5" data-own-secret={secret.name} data-state={secret.state}>
            <SecretName name={secret.name} className="font-medium" />
            {said && <span className={said.isWarning ? 'text-destructive' : 'text-secondary'} data-own-secret-said="">{t(said.key, wording)}</span>}
            <span className="text-secondary @lg:hidden">{secret.state !== 'ended' && `${t('web.ownSecrets.ends')}: `}<Ends secret={secret} /></span>
          </span>
        )
      },
    },
    { key: 'for', header: t('web.ownSecrets.for'), className: 'align-top', cell: (secret) => <For secret={secret} /> },
    { key: 'ends', header: t('web.ownSecrets.ends'), wideOnly: 'small-table', className: 'align-top whitespace-nowrap', cell: (secret) => <Ends secret={secret} /> },
    {
      key: 'do',
      header: <span className="sr-only">{t('web.settings.secrets.columnActions')}</span>,
      className: 'align-top text-end',
      cell: (secret) => (
        <span className="flex flex-wrap justify-end gap-2">
          {mayChange && <SecondaryButton className={THUMB} onClick={() => open('edit', secret)} aria-label={t('web.ownSecrets.replaceOf', { name: secret.name })} data-own-secret-replace={secret.name}>{t('web.ownSecrets.replace')}</SecondaryButton>}
          <SecondaryButton className={`!text-destructive hover:!bg-destructive-tint ${THUMB}`} onClick={() => open('delete', secret)} aria-label={t('web.settings.secrets.deleteOf', { name: secret.name })} data-own-secret-delete={secret.name}>{t('web.settings.secrets.delete')}</SecondaryButton>
        </span>
      ),
    },
  ]

  return (
    <div className="min-w-0" data-own-secrets={state.status} data-own-secrets-of={chosen.slug}>
      <SettingsCard
        id={`${id}-title`}
        icon={KeyRound}
        title={t('web.ownSecrets.title')}
        subtitle={t('web.ownSecrets.intro')}
        toolbar={
          <div className="flex min-w-0 flex-wrap items-end gap-3 lg:justify-end">
            {spaces.length > 1 && (
              <label className="flex min-w-0 max-w-full flex-col gap-1.5 text-label-sm font-medium">
                {t('web.account.usage.space')}
                <select value={chosen.orgId} onChange={(event) => { setNotice(null); onChoose(event.target.value) }} className="h-10 min-w-0 max-w-full rounded-md border border-[color:var(--border-control)] bg-background px-2 font-normal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11 pointer-coarse:h-11" data-own-secrets-space="">
                  {spaces.map((space) => <option key={space.orgId} value={space.orgId}>{spaceName(space, t)}</option>)}
                </select>
              </label>
            )}
            {mayChange && (
              <PrimaryButton ref={add} disabled={isFull} onClick={() => open('edit', null)} className={`min-h-10 gap-2 ${THUMB}`} data-own-secrets-add="">
                <Plus aria-hidden="true" className="size-4 shrink-0" />
                {t('web.ownSecrets.add')}
              </PrimaryButton>
            )}
          </div>
        }
        footer={<p className="text-label-sm text-secondary">{t('web.ownSecrets.neverShown', { mark: '[secret NAME]' })}</p>}
      >
        {/* In a place of its own: what comes together with the first row of the table is a part of it for the voice of the page, and not read out */}
        <div className="contents">{notice && <Notice tone="info">{notice}</Notice>}</div>
        {state.status === 'loading' && <SettingsTableSkeleton />}
        {state.status === 'error' && <LoadFailed error={state.error} onRetry={reload} name="own-secrets" />}
        {mine && isOff && <Notice tone="info"><span data-own-secrets-off="">{t(mine.items.length > 0 ? 'web.ownSecrets.offKept' : 'web.ownSecrets.off', wording)}</span></Notice>}
        {mine && !isOff && !mine.mayAdd && <Notice tone="info"><span data-own-secrets-nowhere="">{t('web.ownSecrets.problem.worksNowhere', wording)}</span></Notice>}
        {isFull && mayChange && <p className="text-label-sm text-secondary">{t('web.ownSecrets.problem.tooMany', { max: formatNumber(mine.limit) })}</p>}
        {mine && mine.items.length === 0 && mayChange && <div data-own-secrets-none=""><ListEmpty icon={KeyRound} title={t('web.settings.secrets.empty')}>{t('web.ownSecrets.emptyHint')}</ListEmpty></div>}
        {mine && mine.items.length > 0 && (
          <SettingsTable
            name="own-secrets"
            className="@container"
            caption={t('web.ownSecrets.caption', { ...wording, org: spaceName(chosen, t) })}
            columns={columns}
            snapshot={{ items: mine.items, status: 'ready', error: null, hasMore: false, loadingMore: false }}
            rowKey={(secret: PersonalSecret) => secret.id}
            rowLabel={(secret) => secret.name}
            emptyText=""
            onLoadMore={() => {}}
            onRetry={() => {}}
          />
        )}
      </SettingsCard>
      {dialog?.kind === 'edit' && mine && (
        <OwnSecretDialog
          key={dialog.one?.id ?? 'new'}
          space={chosen}
          mine={mine}
          one={one}
          kept={dialog.kept}
          onClose={() => setDialog(null)}
          onStale={refresh}
          onSaved={(secret) => {
            setDialog(null)
            set({ ...mine, items: [...mine.items.filter((item) => item.id !== secret.id), secret].sort((a, b) => (a.name < b.name ? -1 : 1)) })
            setNotice(t(dialog.one ? 'web.ownSecrets.changed' : 'web.ownSecrets.added', { name: secret.name }))
          }}
        />
      )}
      {dialog?.kind === 'delete' && one && mine && (
        <ConfirmDialog
          name="delete-own-secret"
          danger
          title={t('web.settings.secrets.deleteTitle', { name: one.name })}
          description={<p>{t('web.ownSecrets.deleteBody')}</p>}
          confirmLabel={t('web.settings.secrets.deleteConfirm')}
          busyLabel={t('web.settings.secrets.deleting')}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            await platform.call('me.secrets.delete', { params: { orgId: chosen.orgId, name: one.name } }).catch((error: unknown) => {
              // another window of the person was faster
              if (!settingsProblem(error).gone) throw error
            })
            setDialog(null)
            set({ ...mine, items: mine.items.filter((item) => item.id !== one.id) })
            setNotice(t('web.settings.secrets.deleted', { name: one.name }))
            add.current?.focus()
          }}
        />
      )}
    </div>
  )
}

function For({ secret }: { secret: PersonalSecret }) {
  const { t, i18n } = useTranslation()
  if (secret.everywhere) return t('web.ownSecrets.everywhere')
  const names = [...secret.workspaces, ...secret.repositories].map(({ name }) => name)
  const more = names.length - PLACES_SHOWN
  if (names.length === 0) return <span className="text-secondary">{t('web.ownSecrets.nothing')}</span>
  return (
    <span className="flex min-w-0 flex-col gap-0.5" title={more > 0 ? formatList(names, { locale: i18n.language || 'en' }) : undefined}>
      {names.slice(0, PLACES_SHOWN).map((name, i) => <bdi key={i} className="wrap-anywhere">{name}</bdi>)}
      {more > 0 && <span className="text-secondary">{t('web.settings.cloudSignIn.morePlaces', { count: more, number: formatNumber(more) })}</span>}
    </span>
  )
}

function Ends({ secret }: { secret: PersonalSecret }) {
  const { t, i18n } = useTranslation()
  if (!secret.endsAt) return <span data-own-secret-ends="never">{t('web.settings.secrets.never')}</span>
  const day = formatDate(lastDayOf(secret.endsAt), { locale: i18n.language || 'en' })
  return <span className={secret.state === 'ended' ? 'text-destructive' : undefined} data-own-secret-ends={secret.state === 'ended' ? 'ended' : 'later'}>{secret.state === 'ended' ? t('web.ownSecrets.ended', { day }) : day}</span>
}
