/**
 * Connections (SRC-2, #896): `/o/<slug>/settings/connections`, for Owners and Admins (`knowledge.connect`): the
 * SharePoint and Confluence connections that knowledge is read through, and the Jira ones that tickets are read through
 * (JSY-1.1).
 *
 * - A card for each: its state, the places with what the last check could read, what is missing by name, what is more
 *   than reading by name, the credential's kind and end (never the credential), and how many files came through it.
 * - A relay in the company's own network (SRC-10): when it was heard of, its version, what waits for it, what it turned down
 *   by its own file, and the code that pairs it.
 * - Any other system with an MCP server: what its server can do, and which of it the agent may use (`ConnectionToolsDialog.tsx`).
 *   Where each person signs in, the reader does so here too (`ConnectionSignInDialog.tsx`).
 * - Who looks after it (SRC-9): they are told before its access ends, and each Owner and Admin can say that they do now.
 * - Check now, change, replace the credential, pause, resume and remove. One action of a card runs at a time.
 * - While the kill switch `specs.knowledge_connections` is off, the page says so and only pausing and removing work.
 * - The list is read again after a change and when a dialog closes, so two Admins see each other's changes.
 * - Below them the places that approved specs are published to (SRC-17, `PublishTargets.tsx`), which are no connections.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { Cable, Plus } from 'lucide-react'
import { isMeetingKind, KNOWLEDGE_CHOOSABLE_KINDS, type KnowledgeConnection, type KnowledgeConnectionKind } from '@nexgile/platform-client'
import { isFocusLost } from '@nexgile/ui/focus-soon'
import { formatNumber } from '../../format'
import { LOCKED, Notice, PrimaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { flagsStore, useFlag, useOpenSystems, useSetFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import { KNOWLEDGE_STATES_FLAG } from '../../specs/knowledge/state-model'
import { KNOWLEDGE_OWNERS_FLAG } from '../../specs/knowledge/owner-model'
import { KNOWLEDGE_VALIDITY_FLAG } from '../../specs/knowledge/validity-model'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { LoadFailed } from '../components/LoadFailed'
import { ProblemNotice } from '../components/ProblemNotice'
import { ListEmpty } from '../components/SettingsList'
import { SettingsLoading } from '../components/SettingsLoading'
import { SettingsColumn, SettingsPageHeading } from '../components/SettingsPageHeading'
import { usePagedList } from '../components/use-paged-list'
import { usePeriodicRefresh } from '../components/use-periodic-refresh'
import { ShellLink } from '../../specs/components/parts'
import { orgGitSettingsPath } from '../../specs/paths'
import { SystemSignInNotes } from '../../system-sign-in/SystemSignInParts'
import { useSystemSignIn } from '../../system-sign-in/use-system-sign-in'
import { OutsideActionsPanel } from '../OutsideActionsPanel'
import { reportSettingsProblem } from '../settings-crash'
import { connectionProblem, FAMILY_KEYS, familyOf, kindAsked, pausedKey, relayRefreshMs, type ConnectionProblem } from './connection-model'
import { ConnectDialog, CredentialDialog, EditConnectionDialog, RemoveConnectionDialog } from './ConnectionDialogs'
import { ConnectionCard, type CardAction } from './ConnectionParts'
import { ConnectionDaysDialog, hasColumns } from './ConnectionDaysDialog'
import { ConnectionOwnerDialog } from './ConnectionOwnerDialog'
import { ConnectionPairDialog } from './ConnectionPairDialog'
import { ConnectionStatesDialog, hasStates } from './ConnectionStatesDialog'
import { ConnectionSignInDialog } from './ConnectionSignInDialog'
import { ConnectionToolsDialog } from './ConnectionToolsDialog'
import { PublishTargets, usePublishTargets } from './PublishTargets'
import { throughRelay } from './relayed-systems'

type Dialog = { kind: 'connect'; of?: KnowledgeConnectionKind } | { kind: 'tools'; connection: KnowledgeConnection; isNew?: boolean } | { kind: 'signIn' | 'edit' | 'states' | 'days' | 'owner' | 'credential' | 'code' | 'remove'; connection: KnowledgeConnection }

const byName = (a: KnowledgeConnection, b: KnowledgeConnection) => a.name.localeCompare(b.name, shownLocale()) || a.id.localeCompare(b.id, shownLocale())

export default function ConnectionsPage() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const enabled = useFlag('specs.knowledge_connections', org.orgId)
  useFlag('specs.knowledge_connected_sources', org.orgId)
  // behind a rollout flag (SRC-4.2): said only once the platform answered that it is on
  const canChoose = enabled && flagsStore.isSetOn(org.orgId, 'specs.knowledge_connected_sources')
  useFlag('specs.knowledge_relay', org.orgId)
  // off until someone turns it on (SRC-10), like the one before: a relay that is there can still be paused and removed
  const relaysOn = enabled && flagsStore.isSetOn(org.orgId, 'specs.knowledge_relay')
  const statesOn = useFlag(KNOWLEDGE_STATES_FLAG, org.orgId)
  const daysOn = useFlag(KNOWLEDGE_VALIDITY_FLAG, org.orgId)
  const ownersOn = useFlag(KNOWLEDGE_OWNERS_FLAG, org.orgId)
  const systemsOn = useFlag('specs.connected_systems', org.orgId)
  // each system is off until someone turns it on (KNW-6, SWI-2): what is connected can still be paused and removed
  const systems = useOpenSystems(org.orgId)
  const careOn = useFlag('specs.knowledge_connection_care', org.orgId)
  const linear = useSetFlag('cloud.ticket_agents', org.orgId)
  const { session } = useSession()
  const [snapshot, list] = usePagedList<KnowledgeConnection>(`connections:${org.orgId}`, async () => ({
    items: (await platform.call('specs.knowledgeConnections.list', { params: { orgId: org.orgId } })).connections,
    nextCursor: null,
  }))
  const targets = usePublishTargets(org.orgId)
  const places = targets[0].items
  // from a page that says what to connect: the form is open with that kind
  const [dialog, setDialog] = useState<Dialog | null>(() => {
    const of = kindAsked(window.location.search)
    return of && enabled ? { kind: 'connect', of } : null
  })
  const [notice, setNotice] = useState<string | null>(null)
  const [running, setRunning] = useState<{ id: string; action: CardAction } | null>(null)
  const [problem, setProblem] = useState<{ id: string; problem: ConnectionProblem } | null>(null)
  const taken = useMemo(() => snapshot.items.map(c => c.name), [snapshot.items])
  const told = useRef<HTMLDivElement>(null)
  const [removals, setRemovals] = useState(0)
  const [ran, setRan] = useState<{ id: string } | null>(null)

  // What a relay reads and when it was heard of changes while nobody does anything here (SRC-10)
  const again = relayRefreshMs(snapshot.items)
  usePeriodicRefresh(() => {
    if (again !== null && !dialog && !running) void list.refresh()
  }, again ?? 60_000)

  // The button that opened the dialog went with its card: the words about it take the focus
  useEffect(() => {
    if (removals > 0) told.current?.focus()
  }, [removals])

  // A button that is disabled while it runs loses the focus, and Pause and Resume take each other's place
  useEffect(() => {
    if (ran && isFocusLost()) document.querySelector<HTMLElement>(`[data-connection="${ran.id}"] button:not(${LOCKED})`)?.focus()
  }, [ran])

  const put = (connection: KnowledgeConnection) => list.update(items => [...items.filter(c => c.id !== connection.id), connection].sort(byName))
  function keep(connection: KnowledgeConnection, words: string) {
    put(connection)
    setNotice(words)
  }

  /** The reader's own sign-in at a system: with the first one its server says what the agent can do there, which is chosen next. */
  const signing = useSystemSignIn({
    client: platform,
    orgId: org.orgId,
    async onChanged(connectionId, isSignedIn) {
      const { connection } = await platform.call('specs.knowledgeConnections.get', { params: { orgId: org.orgId, connectionId } })
      const isFirst = !snapshot.items.some(c => c.id === connectionId && (c.tools ?? []).length > 0)
      put(connection)
      const next: Dialog | null = isSignedIn && isFirst && connection.tools?.some(tool => tool.does !== 'writes') ? { kind: 'tools', connection, isNew: true } : null
      // another form that was opened meanwhile stays
      setDialog(now => (now === null || now.kind === 'signIn' ? next : now))
    },
  })

  function open(next: Dialog) {
    setNotice(null)
    setProblem(null)
    setDialog(next)
  }

  function close() {
    setDialog(null)
    // the form does not open again with Back or when the page is loaded again
    if (kindAsked(window.location.search)) window.history.replaceState(window.history.state, '', window.location.pathname)
    void list.refresh()
  }

  async function run(connection: KnowledgeConnection, action: 'check' | 'lookAfter' | 'pause' | 'resume') {
    if (running) return
    setNotice(null)
    setProblem(null)
    setRunning({ id: connection.id, action })
    try {
      const answer = await platform.call(`specs.knowledgeConnections.${action}`, { params: { orgId: org.orgId, connectionId: connection.id } })
      const { state } = answer.connection
      keep(
        answer.connection,
        action === 'pause' || action === 'lookAfter'
          ? t(action === 'pause' ? pausedKey(connection) : 'web.settings.connections.lookAfterDone', { name: connection.name })
          : state === 'ok'
            ? t(action === 'check' ? 'web.settings.connections.checkedOk' : 'web.settings.connections.resumedOk', { name: connection.name })
            : t('web.settings.connections.checkedFailing', { name: connection.name }),
      )
    } catch (error) {
      const found = connectionProblem(error)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'connections')
      if (!found.silent) setProblem({ id: connection.id, problem: found })
      if (found.gone) void list.refresh()
    } finally {
      setRunning(null)
      setRan({ id: connection.id })
    }
  }

  function act(connection: KnowledgeConnection, action: CardAction) {
    if (action === 'signIn' || action === 'signOut') {
      setNotice(null)
      setProblem(null)
      if (action === 'signIn') signing.signIn(connection.id, null)
      else signing.signOut(connection.id)
    } else if (action === 'edit' || action === 'tools' || action === 'states' || action === 'days' || action === 'owner' || action === 'credential' || action === 'code' || action === 'remove') open({ kind: action, connection })
    else void run(connection, action)
  }

  const orphan = problem && !snapshot.items.some(c => c.id === problem.id)
  return (
    <SettingsColumn>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:[&>div]:min-w-0">
        <SettingsPageHeading title={t('web.settings.connections.title')}>{t(linear ? 'web.settings.connections.descriptionLinear' : 'web.settings.connections.description')}</SettingsPageHeading>
        <PrimaryButton className="min-h-9 shrink-0 gap-2 sm:self-start lg:self-center" disabled={!enabled} onClick={() => open({ kind: 'connect' })} data-connection-action="connect">
          <Plus aria-hidden="true" className="size-4 shrink-0" />
          {t('web.settings.connections.connectTitle')}
        </PrimaryButton>
      </div>
      {!enabled && <Notice tone="info">{t('web.settings.connections.off')}</Notice>}
      {enabled && !relaysOn && snapshot.items.some(c => c.kind === 'relay') && <Notice tone="info"><span data-relays-off="">{t('web.settings.connections.relay.off')}</span></Notice>}
      {enabled && !systemsOn && snapshot.items.some(c => c.kind === 'mcp') && <Notice tone="info"><span data-systems-off="">{t('web.settings.connections.mcp.switchedOff')}</span></Notice>}
      {enabled && snapshot.items.some(c => isMeetingKind(c.kind) && !systems.isOn(c.kind)) && <Notice tone="info"><span data-meetings-off="">{t('web.settings.connections.meetings.switchedOff')}</span></Notice>}
      {notice && <div ref={told} tabIndex={-1} className="outline-none"><Notice tone="info">{notice}</Notice></div>}
      {orphan && <ProblemNotice problem={problem.problem} />}
      {snapshot.status === 'loading' && snapshot.items.length === 0 && <SettingsLoading />}
      {snapshot.status === 'error' && snapshot.items.length === 0 && <LoadFailed error={snapshot.error} onRetry={() => void list.load()} />}
      {snapshot.status === 'ready' && snapshot.items.length === 0 && (
        <ListEmpty icon={Cable} title={t('web.settings.connections.empty')}>{t(linear ? 'web.settings.connections.emptyHintLinear' : 'web.settings.connections.emptyHint')}</ListEmpty>
      )}
      {canChoose && snapshot.items.some(c => KNOWLEDGE_CHOOSABLE_KINDS.includes(c.kind) && systems.isOn(c.kind)) && (
        <p className="text-label-sm" data-connection-choose="">
          {t('web.settings.connections.chooseNext')}{' '}
          <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/knowledge`} className="font-medium text-accent underline underline-offset-2">{t('web.settings.connections.chooseNextLink')}</ShellLink>
        </p>
      )}
      {snapshot.items.some(c => c.fileCount > 0 && KNOWLEDGE_CHOOSABLE_KINDS.includes(c.kind)) && (
        <p className="text-label-sm" data-connection-unread="">
          {t('web.settings.connections.unreadNext')}{' '}
          <ShellLink href={`/o/${encodeURIComponent(org.slug)}/settings/unread-files`} className="font-medium text-accent underline underline-offset-2">{t('web.settings.unreadFiles.title')}</ShellLink>
        </p>
      )}
      {snapshot.items.map(connection => (
        <div key={connection.id} className="flex flex-col gap-2">
          <ConnectionCard
            connection={connection}
            locale={i18n.language || 'en'}
            now={serverNow()}
            running={running?.id === connection.id ? running.action : null}
            signing={signing.of(connection.id)}
            enabled={connection.kind === 'relay' ? relaysOn : connection.kind === 'mcp' ? enabled && systemsOn : isMeetingKind(connection.kind) ? enabled && systems.isOn(connection.kind) : enabled}
            states={statesOn && hasStates(connection.kind)}
            days={daysOn && hasColumns(connection.kind)}
            owner={ownersOn && hasColumns(connection.kind)}
            me={careOn ? (session?.user.id ?? null) : null}
            gitPage={orgGitSettingsPath(org.slug)}
            all={snapshot.items}
            places={places}
            onAction={action => act(connection, action)}
          />
          {problem?.id === connection.id && <ProblemNotice problem={problem.problem} />}
          {dialog?.kind !== 'signIn' && <SystemSignInNotes said={signing.of(connection.id)} onStartOver={() => signing.signIn(connection.id, null)} />}
        </div>
      ))}

      <PublishTargets targets={targets} connections={snapshot.items} relays={relaysOn} onRefresh={() => void list.refresh()} />

      <OutsideActionsPanel />

      {dialog?.kind === 'connect' && (
        <ConnectDialog
          kind={dialog.of}
          connections={snapshot.items}
          relays={relaysOn}
          onRefresh={() => void list.refresh()}
          onClose={close}
          onConnected={(connection) => {
            close()
            // the code is what comes next, and its dialog takes the focus
            if (connection.kind === 'relay') {
              put(connection)
              return setDialog({ kind: 'code', connection })
            }
            // and what the agent can do there is known once somebody signed in
            if (connection.signIn && connection.signIn.mine !== 'done') {
              put(connection)
              return setDialog({ kind: 'signIn', connection })
            }
            // what the agent may do there is known only now
            if (connection.tools?.some(tool => tool.does !== 'writes')) {
              put(connection)
              return setDialog({ kind: 'tools', connection, isNew: true })
            }
            keep(connection, t(connection.state === 'ok' ? 'web.settings.connections.connected' : 'web.settings.connections.connectedFailing', { name: connection.name }))
          }}
        />
      )}
      {dialog?.kind === 'edit' && (
        <EditConnectionDialog
          connection={dialog.connection}
          taken={taken}
          onClose={close}
          onSaved={(connection) => {
            close()
            keep(connection, t('web.settings.connections.saved', { name: connection.name }))
          }}
        />
      )}
      {dialog?.kind === 'signIn' && (
        <ConnectionSignInDialog connection={dialog.connection} said={signing.of(dialog.connection.id)} onSignIn={() => signing.signIn(dialog.connection.id, null)} onClose={close} />
      )}
      {dialog?.kind === 'tools' && (
        <ConnectionToolsDialog
          connection={dialog.connection}
          isNew={dialog.isNew}
          onClose={close}
          onSaved={(connection) => {
            close()
            keep(connection, t(dialog.isNew ? 'web.settings.connections.mcp.connected' : 'web.settings.connections.saved', { name: connection.name }))
          }}
        />
      )}
      {dialog?.kind === 'states' && (
        <ConnectionStatesDialog
          connection={dialog.connection}
          onClose={close}
          onSaved={() => {
            const { name } = dialog.connection
            close()
            setNotice(t('web.settings.connections.states.saved', { name }))
          }}
        />
      )}
      {dialog?.kind === 'owner' && (
        <ConnectionOwnerDialog
          connection={dialog.connection}
          onClose={close}
          onSaved={(connection) => {
            close()
            keep(connection, t(connection.ownerColumn ? 'web.settings.connections.owner.saved' : 'web.settings.connections.owner.cleared', { name: connection.name }))
          }}
        />
      )}
      {dialog?.kind === 'days' && (
        <ConnectionDaysDialog
          connection={dialog.connection}
          onClose={close}
          onSaved={(connection) => {
            close()
            keep(connection, t(connection.validityColumns ? 'web.settings.connections.days.saved' : 'web.settings.connections.days.cleared', { name: connection.name }))
          }}
        />
      )}
      {dialog?.kind === 'credential' && (
        <CredentialDialog
          connection={dialog.connection}
          onClose={close}
          onSaved={(connection) => {
            close()
            keep(connection, t('web.settings.connections.credentialSaved', { name: connection.name }))
          }}
        />
      )}
      {dialog?.kind === 'code' && (
        <ConnectionPairDialog connection={dialog.connection} onClose={close} onPaired={connection => list.update(items => items.map(c => (c.id === connection.id ? connection : c)))} />
      )}
      {dialog?.kind === 'remove' && (
        <RemoveConnectionDialog
          connection={dialog.connection}
          relayed={throughRelay(snapshot.items, dialog.connection.id)}
          places={throughRelay(places, dialog.connection.id)}
          onClose={close}
          onRemoved={(copies, files) => {
            const { connection } = dialog
            close()
            list.update(items => items.filter(c => c.id !== connection.id))
            setRemovals(n => n + 1)
            setNotice(t(files === 0 ? 'web.settings.connections.removed' : FAMILY_KEYS[familyOf(connection.kind)][copies === 'keep' ? 'removedKept' : 'removedDeleted'], { name: connection.name, count: files, number: formatNumber(files) }))
          }}
        />
      )}
    </SettingsColumn>
  )
}
