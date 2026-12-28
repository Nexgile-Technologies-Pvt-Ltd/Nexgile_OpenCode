/**
 * ACC-2: the card the Agent tab and Ask the agent show instead of the agent's buttons when the project's agent has no
 * AI connection it can use (`readiness.ts`). What it says depends on why and on who reads it:
 *
 * - an organisation owner or admin (`canFix`) with no default connection: "Set up the AI the agent uses" and **Set up**,
 *   which opens the AI settings page's own dialog (`ConnectionDialog`, every workspace by default) right here; on save
 *   the new connection becomes the organisation's default (`PUT …/ai-policy` with the version just read, read again
 *   once on 409 `version_conflict`) and the card goes away without a reload. When connections are shared with every
 *   workspace already and only the default is missing, the card names them, and **Use …** makes one of them the default;
 * - an owner or admin whose default connection is shared with chosen workspaces only, or failing (a refused or expired
 *   key, a missing model, in the words of the AI settings page): what is wrong and **Open AI settings**;
 * - anyone else: who sets it up, and a link to the AI settings page, which they may read (not a guest, SGN-10: no settings are theirs);
 * - the kill switch off: agent drafting is turned off for now.
 * - ACC-5: when Nexgile's own model is offered but an owner turned it off (`hostedModel: 'turned_off'`), the card also
 *   says so, since turning it on again is another way to let the agent work.
 *
 * In a personal space every sentence reads the space's own wording (`space-wording.tsx`).
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentReadiness, AiConnection, PlatformClient } from '@nexgile/platform-client'
import { Plug2, Settings2 } from 'lucide-react'
import { Notice, PrimaryButton, SECONDARY_BUTTON_CLASS } from '../../pages/page-parts'
import { ConnectionDialog } from '../../settings/AiConnectionDialog'
import { LAST_ERROR_KEYS } from '../../settings/ai-settings-org-model'
import { codeOf, isHandledBySession } from '../../shell/errors'
import { useSession } from '../../shell/session'
import { ShellLink } from '../components/parts'
import { useNewScreens } from '../hooks/useNewScreens'

export type SetupClient = Pick<PlatformClient, 'call'>

/** A connection that reaches every workspace, so the agent could work on it if it were the default. */
export type UsableConnection = Pick<AiConnection, 'slug' | 'name'>

/** How many of them the card offers; the AI settings have the others. */
export const OFFERED_CONNECTIONS = 5

export interface AgentSetupCardViewProps {
  readiness: AgentReadiness
  /** `/o/<slug>/settings/ai`; null for who can open no settings: a guest of the organisation. */
  settingsHref: string | null
  busy: boolean
  /** An i18n key: what went wrong while setting up. */
  problem: string | null
  /** With no default connection: those that are there already. */
  usable?: readonly UsableConnection[]
  onSetUp(from: HTMLButtonElement): void
  onUse?(slug: string): void
}

/** What the card says for a readiness that is not ready (i18n keys and values). */
export function setupCardOf(readiness: AgentReadiness): {
  kind: 'setUp' | 'openSettings' | 'askAdmin' | 'off'
  titleKey: string
  bodyKey: string
  values: Record<string, string>
} {
  const name = readiness.connection?.name ?? ''
  if (readiness.reason === 'feature_disabled') return { kind: 'off', titleKey: 'specs.agent.setup.offTitle', bodyKey: 'specs.agent.errors.featureDisabled', values: {} }
  // SGN-10: nothing is missing; guests of this organisation work without the agent
  if (readiness.reason === 'guests_off') return { kind: 'off', titleKey: 'specs.agent.setup.guestsOffTitle', bodyKey: 'specs.agent.errors.guestsOff', values: {} }
  if (!readiness.canFix) {
    const bodyKey =
      readiness.reason === 'connection_not_shared' ? 'specs.agent.errors.agentNotShared' : readiness.reason === 'connection_failing' ? 'specs.agent.errors.agentConnectionFailing' : 'specs.agent.setup.askAdmin'
    return { kind: 'askAdmin', titleKey: 'specs.agent.setup.neededTitle', bodyKey, values: {} }
  }
  if (readiness.reason === 'connection_not_shared') return { kind: 'openSettings', titleKey: 'specs.agent.setup.notSharedTitle', bodyKey: 'specs.agent.setup.notShared', values: { name } }
  if (readiness.reason === 'connection_failing') {
    const code = readiness.connection?.lastError?.code
    const error = code && Object.hasOwn(LAST_ERROR_KEYS, code) ? LAST_ERROR_KEYS[code as keyof typeof LAST_ERROR_KEYS] : 'web.settings.ai.lastErrorProvider'
    return { kind: 'openSettings', titleKey: 'specs.agent.setup.failingTitle', bodyKey: 'specs.agent.setup.failing', values: { name, error } }
  }
  return { kind: 'setUp', titleKey: 'specs.agent.setup.title', bodyKey: 'specs.agent.setup.body', values: {} }
}

export function AgentSetupCardView({ readiness, settingsHref, busy, problem, usable, onSetUp, onUse }: AgentSetupCardViewProps) {
  const { t } = useTranslation()
  const card = setupCardOf(readiness)
  const offered = card.kind === 'setUp' ? (usable ?? []).slice(0, OFFERED_CONNECTIONS) : []
  // the Agent tab and Ask the agent may both hold a card
  const headingId = useId()
  // the error's own sentence, from the AI settings page's words
  const values = card.values.error ? { ...card.values, error: t(card.values.error) } : card.values
  const settingsLabel = t(card.kind === 'askAdmin' ? 'specs.agent.setup.viewSettings' : 'specs.agent.setup.openSettings')
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4" aria-labelledby={headingId} data-agent-setup={readiness.reason ?? ''}>
      <header className="flex min-w-0 items-center gap-2.5">
        <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent-tint text-accent">
          <Plug2 className="size-4" />
        </span>
        <h3 id={headingId} className="min-w-0 text-label-lg font-semibold wrap-anywhere tracking-tight">{t(card.titleKey)}</h3>
      </header>
      <p className="text-label-sm wrap-anywhere leading-relaxed text-muted-foreground" data-agent-setup-body="">
        {offered.length > 0 ? t('specs.agent.setup.noDefault') : t(card.bodyKey, values)}
      </p>
      {readiness.hostedModel === 'turned_off' && card.kind !== 'off' && (
        <p className="text-label-sm text-muted-foreground" data-agent-setup-hosted-off="">
          {t('specs.agent.setup.hostedOff')}
        </p>
      )}
      {problem && <Notice>{t(problem)}</Notice>}
      {card.kind !== 'off' && (card.kind === 'setUp' || settingsHref !== null) && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {offered.map(connection => (
            <PrimaryButton key={connection.slug} className="min-h-9 !px-3 text-label-sm wrap-anywhere" disabled={busy} onClick={() => onUse?.(connection.slug)} data-agent-setup-use={connection.slug}>
              {t('specs.agent.setup.use', { name: connection.name })}
            </PrimaryButton>
          ))}
          {card.kind === 'setUp' && offered.length > 0 && (
            <button type="button" className={`${SECONDARY_BUTTON_CLASS} min-h-9 !px-3 text-label-sm`} disabled={busy} onClick={event => onSetUp(event.currentTarget)} data-agent-setup-start="">
              {busy ? t('specs.agent.setup.saving') : t('specs.agent.setup.addAnother')}
            </button>
          )}
          {card.kind === 'setUp' && offered.length === 0 && (
            <PrimaryButton className="min-h-9 !px-3 text-label-sm" disabled={busy} onClick={event => onSetUp(event.currentTarget)} data-agent-setup-start="">
              {busy ? t('specs.agent.setup.saving') : t('specs.agent.setup.setUp')}
            </PrimaryButton>
          )}
          {settingsHref !== null && (
            <ShellLink href={settingsHref} className={`${SECONDARY_BUTTON_CLASS} min-h-9 gap-2 !px-3 text-label-sm no-underline`} data-agent-setup-settings="">
              <Settings2 aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              {settingsLabel}
            </ShellLink>
          )}
        </div>
      )}
    </section>
  )
}

/** Makes `slug` the organisation's default connection, keeping the rest of its policy (read again once on a conflict). */
export async function makeDefaultConnection(client: SetupClient, orgId: string, slug: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const { policy } = await client.call('ai.policy.get', { params: { orgId } })
    try {
      await client.call('ai.policy.put', {
        params: { orgId },
        body: {
          expectedVersion: policy.version,
          allowedModels: policy.allowedModels,
          allowedMcpServers: policy.allowedMcpServers,
          defaultPermissionMode: policy.defaultPermissionMode,
          allowWorkspaceConnections: policy.allowWorkspaceConnections,
          defaultConnectionSlug: slug,
        },
      })
      return
    } catch (error) {
      if (codeOf(error) !== 'version_conflict' || attempt >= 1) throw error
    }
  }
}

/** The connections that are there already and could be the default, while the agent has none (`asked`); empty until they are read, or without the list. */
export function useUsableConnections(client: SetupClient, orgId: string, asked: boolean): readonly UsableConnection[] {
  const [usable, setUsable] = useState<readonly UsableConnection[]>([])
  useEffect(() => {
    if (!asked) return
    let current = true
    client
      .call('ai.connections.list', { params: { orgId } })
      .then(list => { if (current) setUsable(list.items.filter(c => c.workspaceScope === 'all')) })
      .catch(() => undefined)
    return () => { current = false }
  }, [client, orgId, asked])
  return usable
}

export interface AgentSetupCardProps {
  client: SetupClient
  orgId: string
  orgSlug: string
  readiness: AgentReadiness
  /** Reads the readiness again (the card goes away when it is ready). */
  onChanged(): Promise<unknown>
}

/** The card with its dialog: Set up adds a connection for every workspace and makes it the default. */
export function AgentSetupCard({ client, orgId, orgSlug, readiness, onChanged }: AgentSetupCardProps) {
  const { session } = useSession()
  const settingsHref = session?.memberships.some(m => m.orgId === orgId) === false ? null : `/o/${orgSlug}/settings/ai`
  const [dialog, setDialog] = useState<{ takenSlugs: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const alive = useRef(true)
  const setupButton = useRef<HTMLButtonElement | null>(null)
  const newScreens = useNewScreens()
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (dialog || busy) return
    setupButton.current?.focus()
    setupButton.current = null
  }, [dialog, busy])

  const onSetUp = useCallback((from: HTMLButtonElement) => {
    if (busy) return
    setupButton.current = from
    setBusy(true)
    setProblem(null)
    void client
      .call('ai.connections.list', { params: { orgId } })
      .then((list) => {
        if (alive.current) setDialog({ takenSlugs: list.items.map((c) => c.slug) })
      })
      .catch((error: unknown) => {
        if (alive.current && !isHandledBySession(error)) setProblem('specs.agent.setup.loadFailed')
      })
      .finally(() => {
        if (alive.current) setBusy(false)
      })
  }, [busy, client, orgId])

  const usable = useUsableConnections(client, orgId, setupCardOf(readiness).kind === 'setUp')

  const onUse = useCallback(
    (slug: string) => {
      setDialog(null)
      setBusy(true)
      setProblem(null)
      void makeDefaultConnection(client, orgId, slug)
        .catch((error: unknown) => {
          if (alive.current && !isHandledBySession(error)) setProblem('specs.agent.setup.defaultFailed')
        })
        .then(() => onChanged())
        .finally(() => {
          if (alive.current) setBusy(false)
        })
    },
    [client, onChanged, orgId],
  )
  const onSaved = useCallback((connection: AiConnection) => onUse(connection.slug), [onUse])

  return (
    <>
      <AgentSetupCardView readiness={readiness} settingsHref={settingsHref} busy={busy} problem={problem} usable={usable} onSetUp={onSetUp} onUse={onUse} />
      {dialog && (
        <ConnectionDialog
          takenSlugs={dialog.takenSlugs}
          short={newScreens}
          onSaved={onSaved}
          onReload={async () => null}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  )
}
