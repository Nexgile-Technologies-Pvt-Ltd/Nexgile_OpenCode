/**
 * **Publish approved specs** (SRC-17, #920), below the connections: the spaces of Confluence and folders of SharePoint that an
 * Owner or Admin allowed specs to be published to. Each has a credential of its own that may write there and nowhere else; a
 * connection only reads. Nothing is published before a place is added here and an Admin of a project chooses it.
 *
 * A space that only the customer's network reaches is published to through a relay, which has the sign-in: there is none to replace here.
 *
 * Check now, replace the sign-in and remove, one action at a time. While the kill switch `specs.publishing` is off, only
 * removing works, and the section is gone when there is no place.
 */
import { useEffect, useRef, useState } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { BookUp, ExternalLink, Plus } from 'lucide-react'
import type { KnowledgeConnection, PublishTarget } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { useFlag } from '../../shell/flags'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { SettingsCard } from '../components/SettingsCard'
import { ListEmpty } from '../components/SettingsList'
import { SettingsTableSkeleton } from '../components/SettingsLoading'
import type { PagedList, PagedListSnapshot } from '../components/paged-list'
import { usePagedList } from '../components/use-paged-list'
import { formatDate, formatShortDateTime } from '../format'
import { reportSettingsProblem } from '../settings-crash'
import { CREDENTIAL_KEYS, endsSoon, STATE_KEYS } from './connection-model'
import { Fact, Finding, KindAndAddress, SMALL_BUTTON, STATE_TONE } from './ConnectionParts'
import { PUBLISHING_FLAG, publishProblem, targetProblem, type PublishProblem } from './publish-model'
import { AddTargetDialog, TargetCredentialDialog } from './PublishTargetDialogs'

type Action = 'check' | 'credential' | 'remove'
type Dialog = { kind: 'add' } | { kind: 'credential' | 'remove'; target: PublishTarget }

export interface PublishTargetCardProps {
  target: PublishTarget
  /** The name of the relay that publishes there; null: a relay that was removed. */
  relay?: string | null
  locale: string
  now: number
  /** The check runs: its button says so, and the others wait. */
  checking: boolean
  enabled: boolean
  onAction(action: Action): void
}

export function PublishTargetCard({ target, relay, locale, now, checking, enabled, onAction }: PublishTargetCardProps) {
  const { t } = useTranslation()
  const ends = target.credentialExpiresAt ? formatDate(target.credentialExpiresAt, locale) : null
  const problem = target.problem ? publishProblem(target.problem, target.elsewhere, target.through !== undefined) : null
  const button = (action: Action, label: string, off = false) => (
    <SecondaryButton
      className={`${SMALL_BUTTON} ${action === 'remove' ? '!text-destructive hover:!bg-destructive-tint' : ''}`}
      disabled={checking || off}
      aria-label={t('web.settings.connections.actionOf', { action: label, name: target.name })}
      data-publish-action={action}
      onClick={() => onAction(action)}
    >
      {label}
    </SecondaryButton>
  )
  return (
    <div data-publish-target={target.id} data-publish-target-state={target.state}>
      <SettingsCard
        id={`publish-target-${target.id}`}
        icon={BookUp}
        title={<span className="[overflow-wrap:anywhere]">{target.name}</span>}
        subtitle={<KindAndAddress connection={{ ...target, account: null }} />}
        toolbar={<span className={`inline-flex rounded-full px-2.5 py-1 text-caption font-medium ${STATE_TONE[target.state]}`}>{t(STATE_KEYS[target.state])}</span>}
        footer={
          <div className="flex flex-wrap gap-2">
            {button('check', t(checking ? 'web.settings.connections.checking' : 'web.settings.connections.check'), !enabled)}
            {!target.through && button('credential', t('web.settings.connections.replaceCredential'), !enabled)}
            {button('remove', t('web.settings.connections.remove'))}
          </div>
        }
      >
        {problem && <Finding tone="error" name="problem"><p>{t(problem.key, problem.values)}</p><p>{t('web.settings.publishing.stopped')}</p></Finding>}
        {target.state === 'expired' && !problem && <Finding tone="error" name="problem"><p>{t('web.settings.connections.problem.credentialExpired')}</p><p>{t('web.settings.publishing.stopped')}</p></Finding>}
        {endsSoon(target, now) && target.state !== 'expired' && <Finding tone="warning" name="ends">{t('web.settings.connections.endsSoon', { date: ends })}</Finding>}
        <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-label-sm sm:grid-cols-2">
          <Fact label={t('web.settings.publishing.place')}>
            <a href={target.place.url} target="_blank" rel="noopener noreferrer nofollow" referrerPolicy="no-referrer" className="inline-flex min-h-6 items-center gap-1 text-accent underline underline-offset-4" data-publish-place="">
              {target.place.name}
              <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
            </a>
          </Fact>
          <Fact label={t('web.settings.publishing.usedBy')}><span data-publish-projects={target.projects}>{t('web.settings.publishing.projects', { count: target.projects, number: formatNumber(target.projects, { locale }) })}</span></Fact>
          <Fact label={t('web.settings.connections.credentialLabel')}>
            {ends ? t('web.settings.connections.credentialEnds', { kind: t(CREDENTIAL_KEYS[target.credential]), date: ends }) : t(CREDENTIAL_KEYS[target.credential])}
          </Fact>
          {target.through && <Fact label={t('web.settings.connections.jira.relay.through')}><span data-publish-relay="">{relay ?? t('web.settings.connections.jira.relay.throughRemoved')}</span></Fact>}
          <Fact label={t('web.settings.connections.lastCheck')}>{formatShortDateTime(target.lastCheckedAt, locale)}</Fact>
        </dl>
      </SettingsCard>
    </div>
  )
}

const byName = (a: PublishTarget, b: PublishTarget) => a.name.localeCompare(b.name, shownLocale()) || a.id.localeCompare(b.id, shownLocale())

/** Read by the page: its relays say which of their spaces were added, and what goes when one of them is removed. */
export const usePublishTargets = (orgId: string): [PagedListSnapshot<PublishTarget>, PagedList<PublishTarget>] =>
  usePagedList<PublishTarget>(`publish-targets:${orgId}`, async () => ({
    items: (await platform.call('specs.publishTargets.list', { params: { orgId } })).targets,
    nextCursor: null,
  }))

export interface PublishTargetsProps {
  targets: ReturnType<typeof usePublishTargets>
  connections: readonly KnowledgeConnection[]
  /** Relays are turned on. */
  relays: boolean
  /** Reads the connections again. */
  onRefresh(): void
}

export function PublishTargets({ targets: [snapshot, list], connections, relays, onRefresh }: PublishTargetsProps) {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const enabled = useFlag(PUBLISHING_FLAG, org.orgId)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<{ text: string; focus: boolean } | null>(null)
  const [checking, setChecking] = useState<string | null>(null)
  const [problem, setProblem] = useState<{ id: string; problem: PublishProblem } | null>(null)
  const told = useRef<HTMLDivElement>(null)

  // the button that opened the dialog is gone, or lost the focus while it was disabled
  useEffect(() => {
    if (notice?.focus) told.current?.focus()
  }, [notice])

  function keep(target: PublishTarget, text: string) {
    list.update(items => [...items.filter(other => other.id !== target.id), target].sort(byName))
    setNotice({ text, focus: true })
  }
  function open(next: Dialog) {
    setNotice(null)
    setProblem(null)
    setDialog(next)
  }
  function close() {
    setDialog(null)
    void list.refresh()
  }

  async function check(target: PublishTarget) {
    if (checking) return
    setNotice(null)
    setProblem(null)
    setChecking(target.id)
    try {
      const { target: now } = await platform.call('specs.publishTargets.check', { params: { orgId: org.orgId, targetId: target.id } })
      keep(now, t(now.state === 'ok' ? 'web.settings.connections.checkedOk' : 'web.settings.connections.checkedFailing', { name: now.name }))
    } catch (error) {
      const found = targetProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
      if (!found.silent) setProblem({ id: target.id, problem: found })
      if (found.gone) void list.refresh()
    } finally {
      setChecking(null)
    }
  }

  const { items } = snapshot
  if (!enabled && items.length === 0) return null
  return (
    <section aria-labelledby="publish-targets" className="flex min-w-0 flex-col gap-4 border-t border-border pt-6" data-publish-targets={items.length}>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="publish-targets" className="text-label-lg font-semibold">{t('web.settings.publishing.title')}</h2>
          <p className="text-label-sm text-secondary">{t('web.settings.publishing.description')}</p>
        </div>
        <PrimaryButton className="min-h-9 shrink-0 gap-2 sm:self-start lg:self-center" disabled={!enabled} onClick={() => open({ kind: 'add' })} data-publish-action="add">
          <Plus aria-hidden="true" className="size-4 shrink-0" />
          {t('web.settings.publishing.addTitle')}
        </PrimaryButton>
      </div>
      {!enabled && <Notice tone="info">{t('web.settings.publishing.offRemove')}</Notice>}
      {notice && <div ref={told} tabIndex={-1} className="outline-none" data-publish-notice=""><Notice tone="info">{notice.text}</Notice></div>}
      {snapshot.status === 'error' && items.length === 0 && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} />}
      {snapshot.status === 'loading' && items.length === 0 && <SettingsTableSkeleton />}
      {snapshot.status === 'ready' && items.length === 0 && (
        <div data-publish-empty=""><ListEmpty icon={BookUp} title={t('web.settings.publishing.empty')} /></div>
      )}
      {items.map(target => (
        <div key={target.id} className="flex flex-col gap-2">
          <PublishTargetCard
            target={target}
            relay={connections.find(c => c.id === target.through?.connectionId)?.name ?? null}
            locale={i18n.language || 'en'}
            now={serverNow()}
            checking={checking === target.id}
            enabled={enabled}
            onAction={action => (action === 'check' ? void check(target) : open({ kind: action, target }))}
          />
          {problem?.id === target.id && <ProblemNotice problem={problem.problem} />}
        </div>
      ))}

      {dialog?.kind === 'add' && (
        <AddTargetDialog
          targets={items}
          connections={connections}
          relays={relays}
          onRefresh={onRefresh}
          onClose={close}
          onAdded={(target) => {
            close()
            keep(target, t('web.settings.publishing.added', { name: target.name }))
          }}
        />
      )}
      {dialog?.kind === 'credential' && (
        <TargetCredentialDialog
          target={dialog.target}
          onClose={close}
          onSaved={(target) => {
            close()
            keep(target, t('web.settings.connections.credentialSaved', { name: target.name }))
          }}
        />
      )}
      {dialog?.kind === 'remove' && (
        <ConfirmDialog
          name="remove-publish-target"
          danger
          title={t('web.settings.connections.removeTitle', { name: dialog.target.name })}
          description={<p>{t(dialog.target.through ? 'web.settings.publishing.relay.removeHelp' : 'web.settings.publishing.removeHelp', { count: dialog.target.projects, number: formatNumber(dialog.target.projects) })}</p>}
          confirmLabel={t('web.settings.publishing.removeConfirm')}
          busyLabel={t('web.settings.connections.removing')}
          describe={targetProblem}
          onClose={close}
          onConfirm={async () => {
            const { target } = dialog
            await platform.call('specs.publishTargets.delete', { params: { orgId: org.orgId, targetId: target.id } })
            close()
            list.update(all => all.filter(other => other.id !== target.id))
            setNotice({ text: t('web.settings.connections.removed', { name: target.name }), focus: true })
          }}
        />
      )}
    </section>
  )
}
