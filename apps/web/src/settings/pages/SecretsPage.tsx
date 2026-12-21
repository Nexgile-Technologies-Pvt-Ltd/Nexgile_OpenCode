/**
 * Secrets (WEB-07 step 6): `/o/<slug>/settings/secrets` for organisation owners and admins (`secret.org.manage`), and,
 * with `scope: { kind: 'workspace', workspaceId }`, the Secrets tab of a workspace for its owner (step 4; no "Give to
 * every workspace" switch there).
 *
 * - The table: name, kind, "Given to every workspace" (organisation scope), the value's hint (`••••3456`, or `••••`),
 *   updated, last used, expires ("Expired: no longer given to workspaces" once past). PLT-09 never returns a value,
 *   and the page has no control to show or copy one. A name filter; the organisation's 500 rows render at once.
 * - Add secret and Replace value: `SecretDialog`. Delete: `ConfirmByTyping` with the name; running workspaces lose the
 *   secret at their next secrets refresh or start, and a command already running keeps what it read.
 * - The table reads the list again after each change, so two people changing one name both see the final time.
 * - On a workspace's tab a 404 (the workspace was deleted) closes the tab (`onWorkspaceGone`).
 */
import { useEffect, useMemo, useState } from 'react'
import { Clock3, KeyRound, LockKeyhole, Plus, ShieldCheck, Terminal } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SecretMeta } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmByTyping } from '../components/ConfirmByTyping'
import { SettingsCard } from '../components/SettingsCard'
import { ListCount, ListEmpty, ListSearch } from '../components/SettingsList'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from '../components/SettingsTable'
import { usePagedList } from '../components/use-paged-list'
import { formatShortDateTime } from '../format'
import { reportSettingsProblem } from '../settings-crash'
import { SecretDialog, SECRET_KIND_KEYS } from './SecretDialog'
import { deleteSecret, listSecrets } from './secret-form'
import { hintText, isExpired, ORG_SCOPE, secretMatches, secretsProblem, sortSecrets, type SecretProblem, type SecretScope } from './secret-rules'

export interface SecretsPageProps {
  /** Default: the organisation's secrets, as a settings page. */
  scope?: SecretScope
  /** A workspace's tab: the workspace was deleted (404). */
  onWorkspaceGone?(): void
}

type Dialog = { kind: 'add' } | { kind: 'replace'; secret: SecretMeta } | { kind: 'delete'; secret: SecretMeta }

/** A refusal already worded, thrown back to `ConfirmByTyping` to show. */
class WordedProblem {
  constructor(readonly problem: SecretProblem) {}
}

export default function SecretsPage({ scope = ORG_SCOPE, onWorkspaceGone }: SecretsPageProps) {
  if (scope.kind === 'workspace') return <SecretsPanel scope={scope} onWorkspaceGone={onWorkspaceGone} />
  return (
    <SettingsColumn>
      <SecretsPanel scope={scope} />
    </SettingsColumn>
  )
}

// The same table also opens inside a workspace dialog. Stack cells according to the space it has.
const SECRET_LAYOUT = [
  '[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover [&_td]:py-3',
  '@max-[60rem]:[&_thead]:sr-only @max-[60rem]:[&_tbody_tr]:grid @max-[60rem]:[&_tbody_tr]:p-3',
  '@max-[60rem]:[&_td]:flex @max-[60rem]:[&_td]:items-center @max-[60rem]:[&_td]:justify-between @max-[60rem]:[&_td]:gap-3',
  '@min-[38rem]:@max-[60rem]:[&_tbody_tr]:grid-cols-2 @min-[38rem]:@max-[60rem]:[&_tbody_tr]:gap-x-10',
  '@max-[60rem]:[&_td:first-child]:col-span-full @max-[60rem]:[&_td:last-child]:col-span-full',
  '@min-[60rem]:[&_td:first-child]:min-w-44 @min-[60rem]:[&_td]:text-caption @min-[60rem]:[&_td:first-child]:text-label-sm',
  '@min-[60rem]:[&_td:last-child]:w-px @min-[60rem]:[&_td:last-child>div]:flex-nowrap',
  '@max-[60rem]:[&_td]:px-0 @max-[60rem]:[&_td]:py-1 @max-[60rem]:[&_td:last-child]:pt-3',
].join(' ')

/** The help, the table and its dialogs, for either scope. */
export function SecretsPanel({ scope, onWorkspaceGone }: { scope: SecretScope; onWorkspaceGone?(): void }) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const locale = i18n.language || 'en'
  const scopeKey = scope.kind === 'org' ? 'org' : `workspace:${scope.workspaceId}`
  const [snapshot, list] = usePagedList<SecretMeta>(`secrets:${org.orgId}:${scopeKey}`, async () => ({ items: sortSecrets(await listSecrets(platform, org.orgId, scope)), nextCursor: null }))
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const taken = useMemo(() => snapshot.items.map(s => s.name), [snapshot.items])
  const [query, setQuery] = useState('')
  const filtered = query.trim() ? snapshot.items.filter(s => secretMatches(s, query)) : snapshot.items
  const now = Date.now()
  const workspace = scope.kind === 'workspace'
  const mobileLabel = (label: string) => <span className="shrink-0 text-tertiary @min-[60rem]:hidden">{label}</span>

  // After deleting the final row, a later addition should start with a clean filter.
  useEffect(() => {
    if (snapshot.status === 'ready' && !snapshot.items.length) setQuery('')
  }, [snapshot.status, snapshot.items.length])

  // The workspace was deleted while its tab was open
  useEffect(() => {
    if (scope.kind === 'workspace' && snapshot.error && secretsProblem(snapshot.error, scope).gone) onWorkspaceGone?.()
  }, [snapshot.error, scope, onWorkspaceGone])

  const deps = { client: platform, orgId: org.orgId, report: (error: unknown) => reportSettingsProblem(error, 'secrets') }

  const columns: Column<SecretMeta>[] = [
    {
      key: 'name',
      header: <>{t('web.settings.secrets.columnName')}<span className="sr-only"> {t('web.settings.secrets.columnKind')}</span></>,
      cell: s => (
        <span className="flex min-w-0 flex-col gap-1">
          <span className="[overflow-wrap:anywhere] font-mono font-semibold" data-secret-name="">{s.name}</span>
          <span className="text-caption text-secondary" data-secret-kind={s.kind}>{t(SECRET_KIND_KEYS[s.kind])}</span>
        </span>
      ),
    },
    ...(scope.kind === 'org'
      ? [{
          key: 'shared',
          header: t('web.settings.secrets.columnShared'),
          cell: (s: SecretMeta) => (
            <>
              {mobileLabel(t('web.settings.secrets.columnShared'))}
              <span className={`rounded-full px-2 py-1 text-caption font-medium ${s.shareWithWorkspaces ? 'bg-accent-tint text-accent' : 'bg-fill-selected text-secondary'}`} data-secret-shared={String(s.shareWithWorkspaces)}>
                {s.shareWithWorkspaces ? t('web.settings.secrets.yes') : t('web.settings.secrets.no')}
              </span>
            </>
          ),
        }]
      : []),
    {
      key: 'value',
      header: t('web.settings.secrets.columnValue'),
      cell: s => (
        <>
          {mobileLabel(t('web.settings.secrets.columnValue'))}
          <span className="font-mono text-secondary" data-secret-hint={s.valueHint ?? ''} aria-label={s.valueHint ? t('web.settings.secrets.hintLabel', { hint: s.valueHint }) : t('web.settings.secrets.noHintLabel')}>
            {hintText(s.valueHint)}
          </span>
        </>
      ),
    },
    {
      key: 'updated',
      header: t('web.settings.secrets.columnUpdated'),
      className: 'text-secondary',
      cell: s => (
        <>
          {mobileLabel(t('web.settings.secrets.columnUpdated'))}
          <time dateTime={s.updatedAt} data-secret-updated={s.updatedAt}>{formatShortDateTime(s.updatedAt, locale) ?? ''}</time>
        </>
      ),
    },
    {
      key: 'lastUsed',
      header: t('web.settings.secrets.columnLastUsed'),
      className: 'text-secondary',
      cell: s => (
        <>
          {mobileLabel(t('web.settings.secrets.columnLastUsed'))}
          {s.lastUsedAt ? <time dateTime={s.lastUsedAt}>{formatShortDateTime(s.lastUsedAt, locale) ?? ''}</time> : t('web.settings.secrets.never')}
        </>
      ),
    },
    {
      key: 'expires',
      header: t('web.settings.secrets.columnExpires'),
      className: 'text-secondary',
      cell: s => (
        <>
          {mobileLabel(t('web.settings.secrets.columnExpires'))}
          {!s.expiresAt ? t('web.settings.secrets.noExpiry') : isExpired(s, now)
            ? <span className="inline-block max-w-36 font-medium text-destructive" data-secret-expired="">{t('web.settings.secrets.expired')}</span>
            : <time dateTime={s.expiresAt}>{formatShortDateTime(s.expiresAt, locale) ?? ''}</time>}
        </>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('web.settings.secrets.columnActions')}</span>,
      className: 'text-right',
      cell: s => (
        <div className="flex flex-wrap justify-end gap-2 @max-[60rem]:w-full @max-[28rem]:[&>button]:flex-1">
          <SecondaryButton className="whitespace-nowrap !px-3 !text-label-sm" aria-label={t('web.settings.secrets.replaceOf', { name: s.name })} data-secret-control="replace" onClick={() => open({ kind: 'replace', secret: s })}>
            {t('web.settings.secrets.replaceValue')}
          </SecondaryButton>
          <SecondaryButton className="!px-3 !text-label-sm !text-destructive hover:!bg-destructive-tint" aria-label={t('web.settings.secrets.deleteOf', { name: s.name })} data-secret-control="delete" onClick={() => open({ kind: 'delete', secret: s })}>
            {t('web.settings.secrets.delete')}
          </SecondaryButton>
        </div>
      ),
    },
  ]

  function open(next: Dialog) {
    setNotice(null)
    setDialog(next)
  }

  return (
    <div className="flex min-w-0 flex-col gap-6" data-secrets-scope={scope.kind}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {workspace
          ? <p className="min-w-0 flex-1 basis-72 text-label-sm text-secondary">{t('web.settings.secrets.workspaceHelp')}</p>
          : <SettingsPageHeading title={t('web.settings.secrets.title')}>{t('web.settings.secrets.description')}</SettingsPageHeading>}
        <PrimaryButton className="min-h-9 gap-2 max-sm:w-full" onClick={() => open({ kind: 'add' })} data-secret-control="add">
          <Plus aria-hidden="true" className="size-4" />
          {t('web.settings.secrets.add')}
        </PrimaryButton>
      </div>
      {notice && <Notice tone="info">{notice}</Notice>}
      <SettingsCard
        id="settings-secrets"
        icon={KeyRound}
        title={<>{t('web.settings.secrets.savedSecrets')}{snapshot.status === 'ready' && <ListCount count={filtered.length} />}</>}
        toolbar={snapshot.items.length > 0 && <ListSearch label={t('web.settings.secrets.filter')} value={query} onChange={setQuery} />}
        footer={
          <p className="flex items-start gap-2 text-label-sm text-secondary">
            <LockKeyhole aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {t('web.settings.secrets.help')}
          </p>
        }
      >
        <div className="@container">
          <SettingsTable
            name="secrets"
            className={SECRET_LAYOUT}
            caption={workspace ? t('web.settings.secrets.workspaceCaption') : t('web.settings.secrets.caption', { org: org.name })}
            columns={columns}
            snapshot={{ ...snapshot, items: filtered }}
            rowKey={s => s.name}
            rowLabel={s => `${s.name}, ${t(SECRET_KIND_KEYS[s.kind])}`}
            emptyText={snapshot.items.length ? t('web.settings.table.noMatch') : (
              <ListEmpty icon={KeyRound} title={workspace ? t('web.settings.secrets.workspaceEmpty') : t('web.settings.secrets.empty')}>
                {t('web.settings.secrets.emptyHint')}
              </ListEmpty>
            )}
            onLoadMore={() => {}}
            onRetry={() => void list.load()}
          />
        </div>
      </SettingsCard>
      <SettingsCard id="settings-secrets-usage" icon={ShieldCheck} title={t('web.settings.secrets.usageTitle')} accent={false}>
        <div className="grid gap-5 text-label-sm text-secondary lg:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <h3 className="flex items-center gap-2 font-medium text-foreground"><Terminal aria-hidden="true" className="size-4 text-accent" />{t('web.settings.secrets.accessTitle')}</h3>
            <p className="leading-relaxed">{t('web.settings.secrets.accessHelp')}</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <h3 className="flex items-center gap-2 font-medium text-foreground"><Clock3 aria-hidden="true" className="size-4 text-accent" />{t('web.settings.secrets.changesTitle')}</h3>
            <p className="leading-relaxed">{t('web.settings.secrets.changesHelp')}</p>
            {workspace && <p>{t('web.settings.secrets.deletedWithWorkspace')}</p>}
          </div>
        </div>
      </SettingsCard>

      {(dialog?.kind === 'add' || dialog?.kind === 'replace') && (
        <SecretDialog
          scope={scope}
          replacing={dialog.kind === 'replace' ? dialog.secret : null}
          taken={taken}
          onClose={() => setDialog(null)}
          onNameTaken={() => void list.refresh()}
          onWorkspaceGone={onWorkspaceGone}
          onSaved={(secret, mode) => {
            setDialog(null)
            list.update(items => sortSecrets([...items.filter(s => s.name !== secret.name), secret]))
            setNotice(mode === 'add' ? t('web.settings.secrets.added', { name: secret.name }) : t('web.settings.secrets.replaced', { name: secret.name }))
            void list.refresh()
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmByTyping
          name="delete-secret"
          title={t('web.settings.secrets.deleteTitle', { name: dialog.secret.name })}
          description={<p>{t('web.settings.secrets.deleteDescription')}</p>}
          expected={dialog.secret.name}
          typeLabel={t('web.settings.secrets.deleteType')}
          confirmLabel={t('web.settings.secrets.deleteConfirm')}
          busyLabel={t('web.settings.secrets.deleting')}
          describe={error => (error instanceof WordedProblem ? error.problem : secretsProblem(error, scope))}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const name = dialog.secret.name
            const outcome = await deleteSecret(deps, scope, name)
            if (!outcome.ok) {
              if (outcome.problem.gone && scope.kind === 'workspace') {
                setDialog(null)
                onWorkspaceGone?.()
                return
              }
              // Already deleted (by someone else): the table reads again
              if (outcome.problem.gone) void list.refresh()
              throw new WordedProblem(outcome.problem)
            }
            setDialog(null)
            list.update(items => items.filter(s => s.name !== name))
            setNotice(t('web.settings.secrets.deleted', { name }))
            void list.refresh()
          }}
        />
      )}
    </div>
  )
}
