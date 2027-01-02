/**
 * `/o/<slug>/settings/ai` (WEB-17 step 6): the organisation's shared AI connections and the policies its cloud
 * workspaces follow (docs/cloud/organisation-ai.md). Every member sees the page; owners and admins change it
 * (`secret.org.manage` for connections, `org.update` for policies), and the others read it with no key data
 * (`keyLast4` is null for them).
 *
 * - AI in this organisation (`UsesAiPanel.tsx`): whether it uses AI at all. While it uses none, the page has that switch and the
 *   connections that are kept, and nothing else.
 * - Shared connections: name (with the slug a workspace sees, `org-<slug>`), provider, models, workspaces, the key's
 *   last four characters (`••••abcd`), the last error a workspace reported, updated; Add connection (refused before any
 *   request at 50), Edit, Replace key and Delete (typed confirmation; sessions running on it stop working at their next
 *   call). The dialogs are `AiConnectionDialog.tsx`, the rules `ai-settings-org-model.ts`.
 * - A link to `#connect` (the home's "AI model", `CONNECT_HASH`) opens Add connection by itself.
 * - The last error (owners and admins only): the newest error code a workspace's runner reported for the connection
 *   (a refused key, billing, rate limit, a missing model, the provider down or out of reach), in which workspace and
 *   when, so an admin sees why a shared connection fails without opening the workspace. A new key, provider, address
 *   or model list clears it; a rename does not.
 * - Policies: allowed models (one glob a line, with "Test a model id" using the engine's `isModelAllowed`), allowed MCP
 *   servers (`name:`, `url:`, `command:`), the default permissions, "Members may add their own AI connections in
 *   their workspaces" and the default shared connection. Save sends the version the page read; a 409
 *   `version_conflict` shows `web.settings.ai.changedElsewhere` with the edits kept and Reload.
 * - What agents may spend (`AgentLimitsPanel.tsx`), for owners and admins only.
 *
 * - Helpers of the agent (LIV-3, `AgentHelpersPanel.tsx`): how many read at the same time for an answer.
 * - The agent may search the web (AGT-8, `SpecsWebSearchPanel.tsx`): the Ask the agent chat's web search, on by
 *   default; owners and admins switch it, everyone else reads it.
 * - Pages of a spec that the agent wrote are accepted one by one (BIG-3, `AcceptOneByOnePanel.tsx`, behind `specs.full_depth`), off by default.
 * - The agent may look at pictures in files (DRD-8, `DescribePicturesPanel.tsx`), off by default.
 * - Specs in Cowork (CWK-1, `CoworkSpecsPanel.tsx`), on by default.
 * - ACC-5's "Nexgile's model" (`AiHostedModelPanel.tsx`), only while the platform offers it: whether the Specs agent
 *   works on it, and an on/off switch for owners.
 *
 * Changes reach running workspaces at their next heartbeat (about 30 seconds, within a minute).
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { Cable, FileCheck, Globe, Images, ListTodo, Plus, ShieldCheck, Unplug } from 'lucide-react'
import { formatNumber } from '../format'
import { KnowledgeGuide } from '../cloud/KnowledgeGuide'
import { SettingsCard } from './components/SettingsCard'
import { ListCount, ListEmpty } from './components/SettingsList'
import { SettingsSwitch } from './components/SettingsSwitch'
import { useTranslation } from 'react-i18next'
import { SettingsLoading } from './components/SettingsLoading'
import { AI_CONNECTIONS_PER_ORG, type AiConnection, type AiPolicy } from '@nexgile/platform-client'
import { PERMISSION_LEVEL_LABEL_KEYS } from '@/lib/permission-labels'
import { Notice, PrimaryButton, SecondaryButton } from '../pages/page-parts'
import { useCurrentOrg } from '../shell/OrgRoute'
import { useFlagOffByDefault } from '../shell/flags'
import { platform } from '../shell/platform'
import { useKnownSession } from '../shell/session'
import { AgentHelpersPanel } from './AgentHelpersPanel'
import { AgentLimitsPanel } from './AgentLimitsPanel'
import { ConnectionDialog, ReplaceKeyDialog } from './AiConnectionDialog'
import { HostedModelPanel } from './AiHostedModelPanel'
import { LastError } from './AiConnectionLastError'
import { savedWords } from './ai-key-check'
import { ConfirmByTyping } from './components/ConfirmByTyping'
import { ProblemNotice } from './components/ProblemNotice'
import { SettingsColumn, SettingsPageHeading } from './components/SettingsPageHeading'
import { SettingsTable, type SettingsColumn as Column } from './components/SettingsTable'
import { usePagedList } from './components/use-paged-list'
import { formatShortDateTime } from './format'
import { reportSettingsProblem } from './settings-crash'
import { settingsProblem, type SettingsProblem } from './settings-errors'
import { CoworkSpecsPanel } from './CoworkSpecsPanel'
import { DescribePicturesPanel } from './DescribePicturesPanel'
import { DictationPanel } from './DictationPanel'
import { TalkPanel } from './TalkPanel'
import { ModelWordsPanel } from './ModelWordsPanel'
import { AcceptOneByOnePanel } from './AcceptOneByOnePanel'
import { SpecsWebSearchPanel } from './SpecsWebSearchPanel'
import { UsesAiNotRead, UsesAiPanel, useUsesAi } from './UsesAiPanel'
import {
  connectionChoiceName,
  aiPageControls,
  aiProblem,
  atConnectionLimit,
  defaultPermissionModes,
  hasProblems,
  keyHint,
  linesOf,
  modelIdVerdict,
  orgPresetOptions,
  policyBody,
  policyChanged,
  policyFormOf,
  reloadedPolicyForm,
  policyProblems,
  presetLabel,
  PROVIDER_TYPE_KEYS,
  withBypassPermissions,
  workspaceSlugOf,
  type AiProblem,
  type PolicyField,
  type PolicyForm,
} from './ai-settings-org-model'

/** The part of the page that a link leads to: the form that adds a connection. */
export const CONNECT_HASH = '#connect'

type Dialog = { kind: 'add' } | { kind: 'edit'; connection: AiConnection } | { kind: 'key'; connection: AiConnection } | { kind: 'delete'; connection: AiConnection }

const INPUT = 'rounded-md border bg-background px-3 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'
/** A select as wide as its longest option, never wider than the form; WebKit lets the option text widen the page past `max-w-full` unless the select contains its paint. */
const SELECT = 'select-long-label h-9 w-full min-w-0 contain-paint'

/** A refusal already worded, thrown back to `ConfirmByTyping` to show. */
class WordedProblem {
  constructor(readonly problem: SettingsProblem) {}
}

export default function AiSettingsOrgPage() {
  return useCurrentOrg().handedStep ? <HandedPolicies /> : <AiSettings />
}

/** The limits and policies alone, for a colleague who was handed this step (docs/cloud/setup.md); the connections only as names to choose from. */
function HandedPolicies() {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [snapshot] = usePagedList<AiConnection>(`ai-connections:${org.orgId}`, async () => ({ items: (await platform.call('ai.connections.list', { params: { orgId: org.orgId } })).items, nextCursor: null }))
  return (
    <SettingsColumn>
      <SettingsPageHeading title={t('web.home.setup.limits.name')}>{t('web.setupStep.limits.description')}</SettingsPageHeading>
      <SettingsCard icon={ShieldCheck} id="settings-ai-policies" title={t('web.settings.ai.policiesTitle')}>
        <PoliciesPanel connections={snapshot.items} canEdit reads={0} />
      </SettingsCard>
      <AgentLimitsPanel />
    </SettingsColumn>
  )
}

function AiSettings() {
  const { t, i18n } = useTranslation()
  const org = useCurrentOrg()
  const fullDepth = useFlagOffByDefault('specs.full_depth', org.orgId)
  const isOwnInstallation = !!useKnownSession().session?.isSingleOrg
  const locale = i18n.language || 'en'
  const controls = aiPageControls(org)
  const presets = useMemo(() => orgPresetOptions(), [])
  const limit = useRef(AI_CONNECTIONS_PER_ORG)
  const [snapshot, list] = usePagedList<AiConnection>(`ai-connections:${org.orgId}`, async () => {
    const answer = await platform.call('ai.connections.list', { params: { orgId: org.orgId } })
    limit.current = answer.limit
    return { items: [...answer.items].sort((a, b) => a.name.localeCompare(b.name, shownLocale())), nextCursor: null }
  })
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [policyReads, setPolicyReads] = useState(0)
  // ACC-5: Nexgile's model is read again when the default connection may have changed
  const [hostedReads, setHostedReads] = useState(0)
  const connections = snapshot.items
  const atLimit = snapshot.status !== 'loading' && atConnectionLimit(connections.length, limit.current)
  const takenSlugs = useMemo(() => connections.map(c => c.slug), [connections])

  const { usesAi: readUsesAi, isAsked, error: usesAiError, again: askUsesAi, put: setUsesAi } = useUsesAi(org.orgId)
  // an organisation without AI sees its switch, and the connections that it may want to delete
  const usesAi = readUsesAi !== false
  const mayOpen = controls.manageConnections && snapshot.status === 'ready' && !atLimit && usesAi
  useEffect(() => {
    if (!mayOpen) return
    const onHash = () => {
      if (window.location.hash !== CONNECT_HASH) return
      // the form gives the focus back to what had it: its own button, as if that had been pressed
      addButton.current?.focus()
      setDialog(now => now ?? { kind: 'add' })
    }
    onHash()
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [mayOpen])

  function open(next: Dialog) {
    setNotice(null)
    setDialog(next)
  }
  function closeAdded() {
    setDialog(null)
    if (window.location.hash === CONNECT_HASH) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search)
  }

  const columns = useMemo<Column<AiConnection>[]>(() => {
    const fields: Column<AiConnection>[] = [
      {
        key: 'name',
        header: t('web.settings.ai.columnName'),
        cell: c => (
          // Wide enough for a usual name: "anywhere" lets the full table squeeze it to a few letters
          <div className="flex min-w-0 flex-col gap-0.5 xl:min-w-36">
            <span className="[overflow-wrap:anywhere] font-semibold" data-ai-connection-name="">{c.name}</span>
            <span className="break-all font-mono text-tertiary">{workspaceSlugOf(c.slug)}</span>
          </div>
        ),
      },
      {
        key: 'provider',
        header: t('web.settings.ai.columnProvider'),

        cell: c => (
          <span data-ai-connection-preset={c.presetId}>
            {presetLabel(c.presetId, presets)}
            {c.presetId === 'custom' && <span className="text-tertiary"> ({t(PROVIDER_TYPE_KEYS[c.providerType])})</span>}
          </span>
        ),
      },
      {
        key: 'models',
        header: t('web.settings.ai.columnModels'),

        cell: c => (c.models.length === 0
          ? <span className="text-tertiary">{t('web.settings.ai.providerModels')}</span>
          : <span className="[overflow-wrap:anywhere] font-mono text-caption">{c.models.slice(0, 3).join(', ')}{c.models.length > 3 ? ` ${t('web.settings.ai.moreModels', { n: formatNumber(c.models.length - 3) })}` : ''}</span>),
      },
      {
        key: 'workspaces',
        header: t('web.settings.ai.columnWorkspaces'),

        cell: c => <span data-ai-connection-scope={c.workspaceScope}>{c.workspaceScope === 'all' ? t('web.settings.ai.allWorkspaces') : t('web.settings.ai.chosenCount', { count: c.workspaceIds.length })}</span>,
      },
      ...(controls.manageConnections
        ? [{
            key: 'key',
            header: t('web.settings.ai.columnKey'),
            cell: (c: AiConnection) => (
              <span role="img" className="whitespace-nowrap font-mono" data-ai-connection-key={c.keyLast4 ?? ''} aria-label={c.keyLast4 ? t('web.settings.ai.keyEndingIn', { last4: c.keyLast4 }) : t('web.settings.ai.keyHidden')}>
                {keyHint(c.keyLast4)}
              </span>
            ),
          }, {
            key: 'lastError',
            header: t('web.settings.ai.columnLastError'),

            cell: (c: AiConnection) => <LastError lastError={c.lastError} locale={locale} />,
          }]
        : []),
      {
        key: 'updated',
        header: t('web.settings.ai.columnUpdated'),

        cell: c => <time dateTime={c.updatedAt}>{formatShortDateTime(c.updatedAt, locale) ?? ''}</time>,
      },
      ...(controls.manageConnections
        ? [{
            key: 'actions',
            header: <span className="sr-only">{t('web.settings.ai.columnActions')}</span>,
            className: 'text-right',
            cell: (c: AiConnection) => (
              <div className="flex flex-wrap gap-2 xl:justify-end [&>button]:!px-3 [&>button]:!text-label-sm">
                <SecondaryButton aria-label={t('web.settings.ai.editOf', { name: c.name })} data-ai-control="edit" onClick={() => open({ kind: 'edit', connection: c })}>{t('web.settings.ai.edit')}</SecondaryButton>
                <SecondaryButton aria-label={t('web.settings.ai.replaceKeyOf', { name: c.name })} data-ai-control="key" onClick={() => open({ kind: 'key', connection: c })}>{t('web.settings.ai.replaceKey')}</SecondaryButton>
                <SecondaryButton aria-label={t('web.settings.ai.deleteOf', { name: c.name })} className="!text-destructive" data-ai-control="delete" onClick={() => open({ kind: 'delete', connection: c })}>{t('web.settings.ai.delete')}</SecondaryButton>
              </div>
            ),
          }]
        : []),
    ]
    return fields.map(field => {
      if (field.key === 'name' || field.key === 'actions') return field
      return {
        ...field,
        cell: connection => (
          <div className="max-xl:flex max-xl:items-baseline max-xl:justify-between max-xl:gap-3 max-xl:text-right">
            <span aria-hidden="true" className="shrink-0 text-tertiary xl:hidden">{field.header}</span>
            {field.cell(connection)}
          </div>
        ),
      }
    })
  }, [t, locale, presets, controls.manageConnections])

  const rowLabel = useCallback((c: AiConnection) => `${c.name}, ${presetLabel(c.presetId, presets)}`, [presets])

  return (
    <SettingsColumn>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SettingsPageHeading title={t('web.settings.ai.title')}>{t('web.settings.ai.description')}</SettingsPageHeading>
        {controls.manageConnections && usesAi && (
          <PrimaryButton ref={addButton} className="min-h-9 gap-2 max-sm:w-full" onClick={() => open({ kind: 'add' })} disabled={atLimit} aria-disabled={atLimit} data-ai-control="add">
            <Plus aria-hidden="true" className="size-4" />
            {t('web.settings.ai.add')}
          </PrimaryButton>
        )}
      </div>
      {isAsked && <div data-answer-waits="" />}
      {readUsesAi !== null && <UsesAiPanel key={org.orgId} canEdit={controls.editPolicy} usesAi={usesAi} onChanged={setUsesAi} />}
      {usesAiError !== null && <UsesAiNotRead error={usesAiError} onRetry={askUsesAi} />}

      {(usesAi || connections.length > 0) && <SettingsCard
        id="settings-ai-connections"
        icon={Cable}
        title={<>{t('web.settings.ai.connectionsTitle')}{snapshot.status === 'ready' && <ListCount count={connections.length} />}</>}
        footer={<p className="text-label-sm leading-relaxed text-secondary">{t(usesAi ? 'web.settings.ai.connectionsHelp' : 'web.settings.ai.use.kept')}</p>}
      >
        {controls.manageConnections && atLimit && <Notice tone="info">{t('web.settings.ai.limitReached', { max: limit.current })}</Notice>}
        {!controls.manageConnections && <p className="text-label-sm text-secondary" data-ai-read-only="">{t('web.settings.ai.readOnly')}</p>}
        {notice && <Notice tone="info">{notice}</Notice>}
        <SettingsTable
          name="ai-connections"
          className="[&_thead]:bg-sunken [&_tbody_tr:hover]:bg-fill-hover [&_td]:py-3 max-xl:[&_thead]:sr-only max-xl:[&_tbody_tr]:grid max-xl:[&_tbody_tr]:grid-cols-1 max-xl:[&_tbody_tr]:p-3 max-xl:[&_td]:px-0 max-xl:[&_td]:py-1 max-xl:[&_td:has(button)]:pt-3"
          caption={t('web.settings.ai.caption', { org: org.name })}
          columns={columns}
          snapshot={snapshot}
          rowKey={c => c.id}
          rowLabel={rowLabel}
          emptyText={<ListEmpty icon={Unplug} title={t(controls.manageConnections ? 'web.settings.ai.empty' : 'web.settings.ai.emptyMember')} />}
          onLoadMore={() => {}}
          onRetry={() => void list.load()}
        />
      </SettingsCard>}

      {usesAi && <>
      <HostedModelPanel reads={hostedReads + policyReads} />

      <SettingsCard icon={ShieldCheck} id="settings-ai-policies" title={t('web.settings.ai.policiesTitle')}>
        <PoliciesPanel connections={connections} canEdit={controls.editPolicy} reads={policyReads} onStored={() => setHostedReads(n => n + 1)} />
      </SettingsCard>

      <ModelWordsPanel reads={hostedReads + policyReads} />

      <DictationPanel reads={connections.length} />
      <TalkPanel reads={connections.length} />

      {controls.editPolicy && <AgentLimitsPanel />}

      <AgentHelpersPanel canEdit={controls.editPolicy} />

      <SettingsCard icon={Globe} id="settings-ai-web-search" title={t('web.settings.ai.webSearch.title')}>
        <SpecsWebSearchPanel canEdit={controls.editPolicy} />
      </SettingsCard>

      {fullDepth === 'on' && (
        <SettingsCard icon={FileCheck} id="settings-ai-one-by-one" title={t('web.settings.ai.oneByOne.title')}>
          <AcceptOneByOnePanel canEdit={controls.editPolicy} />
        </SettingsCard>
      )}

      <SettingsCard icon={Images} id="settings-ai-pictures" title={t('web.settings.ai.pictures.title')}>
        <DescribePicturesPanel canEdit={controls.editPolicy} />
      </SettingsCard>

      <SettingsCard icon={ListTodo} id="settings-ai-cowork-specs" title={t('web.settings.ai.coworkSpecs.title')}>
        <CoworkSpecsPanel canEdit={controls.editPolicy} />
      </SettingsCard>
      </>}

      {(dialog?.kind === 'add' || dialog?.kind === 'edit') && (
        <ConnectionDialog
          editing={dialog.kind === 'edit' ? dialog.connection : null}
          takenSlugs={takenSlugs}
          onClose={closeAdded}
          onReload={async () => {
            await list.refresh()
            const id = dialog.kind === 'edit' ? dialog.connection.id : null
            return id ? list.getSnapshot().items.find(c => c.id === id) ?? null : null
          }}
          onSaved={(connection, mode, check) => {
            closeAdded()
            const isNewPlace = isOwnInstallation && !!connection.baseUrl && !list.getSnapshot().items.some(c => c.baseUrl === connection.baseUrl)
            list.update(items => [...items.filter(c => c.id !== connection.id), connection].sort((a, b) => a.name.localeCompare(b.name, shownLocale())))
            const said = savedWords(t, connection.name, check, t(mode === 'add' ? 'web.settings.ai.added' : 'web.settings.ai.updated', { name: connection.name }), isNewPlace)
            setNotice(said)
            void list.refresh()
            if (mode !== 'add') return
            // The first one becomes the default: the form of the policies shows it, and whoever added it reads that nothing else is to do
            setPolicyReads(n => n + 1)
            setHostedReads(n => n + 1)
            void platform.call('ai.policy.get', { params: { orgId: org.orgId } }).then(
              ({ policy }) => { if (policy.defaultConnectionSlug === connection.slug) setNotice(now => (now === said ? savedWords(t, connection.name, check, t('web.settings.ai.addedAsDefault', { name: connection.name }), isNewPlace) : now)) },
              () => undefined,
            )
          }}
        />
      )}
      {dialog?.kind === 'key' && (
        <ReplaceKeyDialog
          connection={dialog.connection}
          onClose={() => setDialog(null)}
          onSaved={(connection, check) => {
            setDialog(null)
            list.update(items => items.map(c => (c.id === connection.id ? connection : c)))
            setNotice(savedWords(t, connection.name, check, t('web.settings.ai.keyReplaced', { name: connection.name })))
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <ConfirmByTyping
          name="delete-ai-connection"
          title={t('web.settings.ai.deleteTitle', { name: dialog.connection.name })}
          description={<p>{t('web.settings.ai.deleteDescription')}</p>}
          expected={dialog.connection.name}
          typeLabel={t('web.settings.ai.deleteType')}
          confirmLabel={t('web.settings.ai.deleteConfirm')}
          busyLabel={t('web.settings.ai.deleting')}
          describe={error => (error instanceof WordedProblem ? error.problem : settingsProblem(error))}
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            const { id, name } = dialog.connection
            try {
              await platform.call('ai.connections.delete', { params: { orgId: org.orgId, connectionId: id } })
            } catch (error) {
              const problem = settingsProblem(error)
              // Already deleted (by someone else): the table reads again
              if (problem.gone) void list.refresh()
              else if (problem.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
              throw new WordedProblem(problem)
            }
            setDialog(null)
            list.update(items => items.filter(c => c.id !== id))
            setNotice(t('web.settings.ai.deleted', { name }))
            // The policy's default connection is cleared with it
            setPolicyReads(n => n + 1)
            void list.refresh()
          }}
        />
      )}
    </SettingsColumn>
  )
}

/** The policies: read from the platform, a form for owners and admins, the values for everyone else. */
function PoliciesPanel({ connections, canEdit, reads, onStored }: { connections: readonly AiConnection[]; canEdit: boolean; reads: number; onStored?: () => void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const [stored, setStored] = useState<AiPolicy | null>(null)
  const [loadProblem, setLoadProblem] = useState<SettingsProblem | null>(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let current = true
    setLoadProblem(null)
    platform.call('ai.policy.get', { params: { orgId: org.orgId } }).then(
      (answer) => { if (current) setStored(answer.policy) },
      (error: unknown) => { if (current) setLoadProblem(settingsProblem(error)) },
    )
    return () => { current = false }
  }, [org.orgId, reads, round])

  if (loadProblem) {
    return (
      <div className="flex flex-col gap-2">
        <ProblemNotice problem={loadProblem} inline />
        <div><SecondaryButton onClick={() => setRound(n => n + 1)}>{t('web.settings.ai.retry')}</SecondaryButton></div>
      </div>
    )
  }
  if (!stored) return <SettingsLoading />
  return canEdit
    ? <PolicyFormView key={org.orgId} stored={stored} connections={connections} onStored={(policy) => { setStored(policy); onStored?.() }} />
    : <PolicyReadOnly policy={stored} connections={connections} />
}

function connectionName(slug: string | null, connections: readonly AiConnection[]): string | null {
  if (!slug) return null
  return connections.find(c => c.slug === slug)?.name ?? slug
}

/** What a member who is not an admin sees. */
function PolicyReadOnly({ policy, connections }: { policy: AiPolicy; connections: readonly AiConnection[] }) {
  const { t } = useTranslation()
  const hasLookBack = useFlagOffByDefault('cloud.look_back', useCurrentOrg().orgId) === 'on'
  const list = (values: string[] | null) => (values === null
    ? t('web.settings.ai.notManaged')
    : values.length === 0 ? t('web.settings.ai.noneAllowed') : values.join(', '))
  const rows: [string, string, string][] = [
    ['allowedModels', t('web.settings.ai.allowedModels'), list(policy.allowedModels)],
    ['allowedMcpServers', t('web.settings.ai.allowedMcpServers'), list(policy.allowedMcpServers)],
    ['defaultPermissionMode', t('web.settings.ai.permissionMode'), policy.defaultPermissionMode ? t(PERMISSION_LEVEL_LABEL_KEYS[policy.defaultPermissionMode]) : t('web.settings.ai.notManaged')],
    ['allowBypassPermissions', t('web.settings.ai.allowBypassPermissions'), policy.allowBypassPermissions ? t('web.settings.ai.yes') : t('web.settings.ai.no')],
    ['allowWorkspaceConnections', t('web.settings.ai.allowWorkspaceConnections'), policy.allowWorkspaceConnections ? t('web.settings.ai.yes') : t('web.settings.ai.no')],
    ...(hasLookBack ? [['allowLookBack', t('web.settings.ai.allowLookBack'), policy.allowLookBack === false ? t('web.settings.ai.no') : t('web.settings.ai.yes')] satisfies [string, string, string]] : []),
    ['defaultConnectionSlug', t('web.settings.ai.defaultConnection'), connectionName(policy.defaultConnectionSlug, connections) ?? t('web.settings.ai.none')],
  ]
  return (
    <div className="flex flex-col gap-3" data-ai-policy-read-only="">
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-label-sm sm:grid-cols-[minmax(0,16rem)_1fr]">
        {rows.map(([key, label, value]) => (
          <div key={key} className="contents">
            <dt className="font-medium">{label}</dt>
            <dd className="break-all text-foreground/80" data-ai-policy={key}>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-label-sm text-foreground/70">{t('web.settings.ai.policiesReadOnly')}</p>
    </div>
  )
}

/** The policy form of owners and admins. */
function PolicyFormView({ stored, connections, onStored }: { stored: AiPolicy; connections: readonly AiConnection[]; onStored(policy: AiPolicy): void }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const id = useId()
  const hasLookBack = useFlagOffByDefault('cloud.look_back', org.orgId) === 'on'
  const [base, setBase] = useState(stored)
  const [form, setForm] = useState<PolicyForm>(() => policyFormOf(stored))
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<AiProblem | null>(null)
  const [justSaved, setJustSaved] = useState(false)
  const [testId, setTestId] = useState('')
  const slugs = connections.map(c => c.slug)
  const problems = policyProblems(form, slugs)
  const changed = policyChanged(form, base)
  // Nobody saved them yet, although the first connection may be the default already: keeping what is there says that somebody looked at them,
  // which is a step of the setup
  const keeps = base.updatedAt === null && !changed

  // A read of the stored policy (after a connection was deleted) shows it unless the form holds edits
  useEffect(() => {
    if (stored === base) return
    if (!policyChanged(form, base)) setForm(policyFormOf(stored))
    setBase(stored)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new stored policy starts this
  }, [stored])

  function change(next: Partial<PolicyForm>) {
    setForm(current => ({ ...current, ...next }))
    setJustSaved(false)
    setTouched(true)
    if (problem && !problem.conflict) setProblem(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || (!changed && !keeps)) return
    if (hasProblems(problems)) {
      setTouched(true)
      return
    }
    setBusy(true)
    setProblem(null)
    setJustSaved(false)
    try {
      const answer = await platform.call('ai.policy.put', { params: { orgId: org.orgId }, body: policyBody(form, base.version) })
      setBase(answer.policy)
      onStored(answer.policy)
      setForm(policyFormOf(answer.policy))
      setJustSaved(true)
    } catch (error) {
      const found = aiProblem(error)
      if (!found.silent) setProblem(found)
      if (found.key.startsWith('web.common.unexpected')) reportSettingsProblem(error, 'ai')
    } finally {
      setBusy(false)
    }
  }

  async function reload() {
    setBusy(true)
    try {
      const answer = await platform.call('ai.policy.get', { params: { orgId: org.orgId } })
      setForm(reloadedPolicyForm(form, base, answer.policy))
      setBase(answer.policy)
      onStored(answer.policy)
      setProblem(null)
    } catch (error) {
      setProblem(aiProblem(error))
    } finally {
      setBusy(false)
    }
  }

  const fieldProblem = (field: PolicyField) => {
    const local = touched ? problems[field] : undefined
    const found = local ?? problem?.fieldReasons?.[field]
    return found ? t(found.key, found.values) : null
  }
  const verdict = modelIdVerdict(form, testId)
  const modelLines = linesOf(form.models).length
  const mcpLines = linesOf(form.mcpServers).length

  return (
    <form noValidate onSubmit={event => void submit(event)} className="flex flex-col gap-5" aria-labelledby="settings-ai-policies" data-ai-policy-form="">
      {problem?.conflict && (
        <div role="alert" className="flex flex-col gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-label-sm text-destructive" data-ai-conflict="">
          <span>{t('web.settings.ai.changedElsewhere')}</span>
          <div><SecondaryButton onClick={() => void reload()} disabled={busy} data-ai-reload="">{t('web.settings.ai.reload')}</SecondaryButton></div>
        </div>
      )}

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4 rounded-lg border border-border bg-sunken p-4">
          <GlobList
            id={`${id}-models`}
            title={t('web.settings.ai.allowedModels')}
            toggleLabel={t('web.settings.ai.limitModels')}
            hint={t('web.settings.ai.allowedModelsHint')}
            on={form.limitModels}
            text={form.models}
            count={modelLines}
            error={fieldProblem('allowedModels')}
            busy={busy}
            name="allowedModels"
            onToggle={on => change({ limitModels: on })}
            onText={text => change({ models: text })}
          />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-test`} className="text-label-sm font-medium">{t('web.settings.ai.testModel')}</label>
            <div className="flex flex-wrap items-center gap-3">
              <input
                id={`${id}-test`}
                value={testId}
                placeholder="gpt-6-luna"
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                onChange={event => setTestId(event.target.value)}
                className={`h-9 w-64 max-w-full font-mono ${INPUT} border-[color:var(--border-control)]`}
                aria-describedby={`${id}-verdict`}
                data-ai-test-model=""
              />
              <span id={`${id}-verdict`} role="status" className={`text-label-sm ${verdict === 'notAllowed' ? 'text-destructive' : 'text-foreground/80'}`} data-ai-verdict={verdict ?? ''}>
                {verdict === 'allowed' ? t('web.settings.ai.verdictAllowed') : verdict === 'notAllowed' ? t('web.settings.ai.verdictNotAllowed') : verdict === 'notManaged' ? t('web.settings.ai.verdictNotManaged') : ''}
              </span>
            </div>
          </div>
        </div>
        <div className="min-w-0 rounded-lg border border-border bg-sunken p-4">
          <GlobList
            id={`${id}-mcp`}
            title={t('web.settings.ai.allowedMcpServers')}
            toggleLabel={t('web.settings.ai.limitMcpServers')}
            hint={t('web.settings.ai.allowedMcpServersHint')}
            on={form.limitMcpServers}
            text={form.mcpServers}
            count={mcpLines}
            error={fieldProblem('allowedMcpServers')}
            busy={busy}
            name="allowedMcpServers"
            onToggle={on => change({ limitMcpServers: on })}
            onText={text => change({ mcpServers: text })}
          />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-mode`} className="text-label-sm font-medium">{t('web.settings.ai.permissionMode')}</label>
          <select
            id={`${id}-mode`}
            value={form.permissionMode}
            disabled={busy}
            onChange={event => change({ permissionMode: event.target.value as PolicyForm['permissionMode'] })}
            className={`${SELECT} ${INPUT} ${fieldProblem('defaultPermissionMode') ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
            aria-describedby={`${id}-mode-hint${fieldProblem('defaultPermissionMode') ? ` ${id}-mode-error` : ''}`}
            data-ai-policy-field="defaultPermissionMode"
          >
            <option value="">{t('web.settings.ai.permissionModeNotSet')}</option>
            {defaultPermissionModes(form).map(mode => <option key={mode} value={mode}>{t(PERMISSION_LEVEL_LABEL_KEYS[mode])}</option>)}
          </select>
          <p id={`${id}-mode-hint`} className="text-label-sm text-tertiary">{t('web.settings.ai.permissionModeHint')}</p>
          {fieldProblem('defaultPermissionMode') && <p id={`${id}-mode-error`} className="text-label-sm text-destructive">{fieldProblem('defaultPermissionMode')}</p>}
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={`${id}-default`} className="text-label-sm font-medium">{t('web.settings.ai.defaultConnection')}</label>
          <select
            id={`${id}-default`}
            value={form.defaultConnectionSlug}
            disabled={busy}
            onChange={event => change({ defaultConnectionSlug: event.target.value })}
            className={`${SELECT} ${INPUT} ${fieldProblem('defaultConnectionSlug') ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
            aria-describedby={`${id}-default-hint${fieldProblem('defaultConnectionSlug') ? ` ${id}-default-error` : ''}`}
            data-ai-policy-field="defaultConnectionSlug"
          >
            <option value="">{t('web.settings.ai.none')}</option>
            {form.defaultConnectionSlug && !slugs.includes(form.defaultConnectionSlug) && <option value={form.defaultConnectionSlug}>{form.defaultConnectionSlug}</option>}
            {connections.map(c => <option key={c.slug} value={c.slug}>{connectionChoiceName(c, connections)}</option>)}
          </select>
          <p id={`${id}-default-hint`} className="text-label-sm text-tertiary">{t('web.settings.ai.defaultConnectionHint')}</p>
          {fieldProblem('defaultConnectionSlug') && <p id={`${id}-default-error`} className="text-label-sm text-destructive">{fieldProblem('defaultConnectionSlug')}</p>}
        </div>
      </div>
      <div className="flex flex-col gap-2">
        <label className="flex cursor-pointer items-center gap-3 text-label-sm font-medium">
          <SettingsSwitch
            checked={form.allowBypassPermissions}
            disabled={busy}
            aria-describedby={`${id}-bypass-hint`}
            onChange={event => change(withBypassPermissions(form, event.target.checked))}
            data-ai-policy-field="allowBypassPermissions"
          />
          {t('web.settings.ai.allowBypassPermissions')}
        </label>
        <p id={`${id}-bypass-hint`} className="text-label-sm text-tertiary">{t('web.settings.ai.allowBypassPermissionsHint')}</p>
      </div>
      <div className="flex flex-col gap-2">
        <label className="flex cursor-pointer items-center gap-3 text-label-sm font-medium">
          <SettingsSwitch
            checked={form.allowWorkspaceConnections}
            disabled={busy}
            aria-describedby={`${id}-own-hint`}
            onChange={event => change({ allowWorkspaceConnections: event.target.checked })}
            data-ai-policy-field="allowWorkspaceConnections"
          />
          {t('web.settings.ai.allowWorkspaceConnections')}
        </label>
        <p id={`${id}-own-hint`} className="text-label-sm text-tertiary">{t('web.settings.ai.allowWorkspaceConnectionsHint')}</p>
      </div>
      {hasLookBack && (
        <div className="flex flex-col gap-2">
          <label className="flex cursor-pointer items-center gap-3 text-label-sm font-medium">
            <SettingsSwitch
              checked={form.allowLookBack !== false}
              disabled={busy}
              aria-describedby={`${id}-look-back-hint`}
              onChange={event => change({ allowLookBack: event.target.checked })}
              data-ai-policy-field="allowLookBack"
            />
            {t('web.settings.ai.allowLookBack')}
          </label>
          <p id={`${id}-look-back-hint`} className="text-label-sm text-tertiary">{t('web.settings.ai.allowLookBackHint')}</p>
          <KnowledgeGuide part="lookBack" />
        </div>
      )}

      {problem && !problem.conflict && !problem.fieldReasons && <ProblemNotice problem={problem} />}
      {justSaved && <Notice tone="info">{t('web.settings.ai.policySaved')}</Notice>}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <PrimaryButton type="submit" disabled={busy || (!changed && !keeps)} aria-disabled={busy || (!changed && !keeps)} data-ai-policy-save="">
          {busy ? t('web.settings.ai.saving') : t(keeps ? 'web.settings.ai.keepDefaults' : 'web.settings.ai.save')}
        </PrimaryButton>
        <span className="text-label-sm text-foreground/70">{t(keeps ? 'web.settings.ai.keepDefaultsHint' : 'web.settings.ai.appliesWithinMinute')}</span>
      </div>
    </form>
  )
}

/** A policy list: off (not managed) or a list, one glob a line. */
function GlobList({ id, title, toggleLabel, hint, on, text, count, error, busy, name, onToggle, onText }: {
  id: string
  title: string
  toggleLabel: string
  hint: string
  on: boolean
  text: string
  count: number
  error: string | null
  busy: boolean
  name: string
  onToggle(on: boolean): void
  onText(text: string): void
}) {
  const { t } = useTranslation()
  return (
    <fieldset className="flex min-w-0 flex-col gap-2" data-ai-policy-list={name}>
      <legend className="mb-1 text-label-sm font-semibold">{title}</legend>
      <label className="flex cursor-pointer items-center gap-3 text-label-sm font-medium">
        <SettingsSwitch checked={on} disabled={busy} onChange={event => onToggle(event.target.checked)} data-ai-policy-toggle={name} />
        {toggleLabel}
      </label>
      {on && (
        <>
          <label htmlFor={`${id}-text`} className="sr-only">{title}</label>
          <textarea
            id={`${id}-text`}
            rows={5}
            value={text}
            disabled={busy}
            spellCheck={false}
            autoCapitalize="none"
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`}
            onChange={event => onText(event.target.value)}
            className={`min-h-28 py-2 font-mono ${INPUT} ${error ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
            data-ai-policy-text={name}
          />
          <p id={`${id}-hint`} className="text-label-sm text-tertiary">{hint}</p>
          <p className="text-label-sm text-foreground/70" aria-live="polite">{count === 0 ? t('web.settings.ai.emptyListWarning') : t('web.settings.ai.entries', { count })}</p>
          {error && <p id={`${id}-error`} className="text-label-sm text-destructive" data-ai-error={name}>{error}</p>}
        </>
      )}
    </fieldset>
  )
}
