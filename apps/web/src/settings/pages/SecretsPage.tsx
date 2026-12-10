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
import { useTranslation } from 'react-i18next'
import type { SecretMeta } from '@nexgile/platform-client'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmByTyping } from '../components/ConfirmByTyping'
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
  const { t } = useTranslation()
  if (scope.kind === 'workspace') return <SecretsPanel scope={scope} onWorkspaceGone={onWorkspaceGone} />
  return (
    <SettingsColumn wide>
      <SettingsPageHeading title={t('web.settings.secrets.title')}>{t('web.settings.secrets.description')}</SettingsPageHeading>
      <SecretsPanel scope={scope} />
    </SettingsColumn>
  )
}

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
  const now = Date.now()

  // The workspace was deleted while its tab was open
  useEffect(() => {
    if (scope.kind === 'workspace' && snapshot.error && secretsProblem(snapshot.error, scope).gone) onWorkspaceGone?.()
  }, [snapshot.error, scope, onWorkspaceGone])

  const deps = { client: platform, orgId: org.orgId, report: (error: unknown) => reportSettingsProblem(error, 'secrets') }

  const columns: Column<SecretMeta>[] = [
    {
      key: 'name',
      header: t('web.settings.secrets.columnName'),
      cell: s => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="min-w-[10ch] break-all font-mono font-medium md:min-w-[16ch]" data-secret-name="">{s.name}</span>
          <span className="text-foreground/60 md:hidden">{t(SECRET_KIND_KEYS[s.kind])}</span>
        </div>
      ),
    },
    { key: 'kind', header: t('web.settings.secrets.columnKind'), wideOnly: true, cell: s => <span data-secret-kind={s.kind}>{t(SECRET_KIND_KEYS[s.kind])}</span> },
    ...(scope.kind === 'org'
      ? [{
          key: 'shared',
          header: t('web.settings.secrets.columnShared'),
          wideOnly: true,
          cell: (s: SecretMeta) => <span data-secret-shared={String(s.shareWithWorkspaces)}>{s.shareWithWorkspaces ? t('web.settings.secrets.yes') : t('web.settings.secrets.no')}</span>,
        }]
      : []),
    {
      key: 'value',
      header: t('web.settings.secrets.columnValue'),
      cell: s => (
        <span className="font-mono" data-secret-hint={s.valueHint ?? ''} aria-label={s.valueHint ? t('web.settings.secrets.hintLabel', { hint: s.valueHint }) : t('web.settings.secrets.noHintLabel')}>
          {hintText(s.valueHint)}
        </span>
      ),
    },
    {
      key: 'updated',
      header: t('web.settings.secrets.columnUpdated'),
      wideOnly: true,
      cell: s => <time dateTime={s.updatedAt} data-secret-updated={s.updatedAt}>{formatShortDateTime(s.updatedAt, locale) ?? ''}</time>,
    },
    {
      key: 'lastUsed',
      header: t('web.settings.secrets.columnLastUsed'),
      wideOnly: true,
      cell: s => (s.lastUsedAt ? <time dateTime={s.lastUsedAt}>{formatShortDateTime(s.lastUsedAt, locale) ?? ''}</time> : t('web.settings.secrets.never')),
    },
    {
      key: 'expires',
      header: t('web.settings.secrets.columnExpires'),
      wideOnly: true,
      cell: s => {
        if (!s.expiresAt) return t('web.settings.secrets.noExpiry')
        if (isExpired(s, now)) return <span className="text-destructive" data-secret-expired="">{t('web.settings.secrets.expired')}</span>
        return <time dateTime={s.expiresAt}>{formatShortDateTime(s.expiresAt, locale) ?? ''}</time>
      },
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('web.settings.secrets.columnActions')}</span>,
      className: 'text-right',
      cell: s => (
        <div className="flex flex-wrap justify-end gap-2">
          <SecondaryButton aria-label={t('web.settings.secrets.replaceOf', { name: s.name })} data-secret-control="replace" onClick={() => open({ kind: 'replace', secret: s })}>
            {t('web.settings.secrets.replaceValue')}
          </SecondaryButton>
          <SecondaryButton aria-label={t('web.settings.secrets.deleteOf', { name: s.name })} data-secret-control="delete" onClick={() => open({ kind: 'delete', secret: s })}>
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
    <div className="flex flex-col gap-4" data-secrets-scope={scope.kind}>
      <div className="flex max-w-3xl flex-col gap-2 text-label-sm text-foreground/70">
        <p>{t('web.settings.secrets.help')}</p>
        {scope.kind === 'workspace' && (
          <>
            <p>{t('web.settings.secrets.workspaceHelp')}</p>
            <p>{t('web.settings.secrets.deletedWithWorkspace')}</p>
          </>
        )}
      </div>
      <div>
        <PrimaryButton onClick={() => open({ kind: 'add' })} data-secret-control="add">{t('web.settings.secrets.add')}</PrimaryButton>
      </div>
      {notice && <Notice tone="info">{notice}</Notice>}
      <SettingsTable
        name="secrets"
        caption={scope.kind === 'org' ? t('web.settings.secrets.caption', { org: org.name }) : t('web.settings.secrets.workspaceCaption')}
        columns={columns}
        snapshot={snapshot}
        rowKey={s => s.name}
        rowLabel={s => `${s.name}, ${t(SECRET_KIND_KEYS[s.kind])}`}
        emptyText={scope.kind === 'org' ? t('web.settings.secrets.empty') : t('web.settings.secrets.workspaceEmpty')}
        onLoadMore={() => {}}
        onRetry={() => void list.load()}
        filter={{ label: t('web.settings.secrets.filter'), match: (s: SecretMeta, text: string) => secretMatches(s, text) }}
      />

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
