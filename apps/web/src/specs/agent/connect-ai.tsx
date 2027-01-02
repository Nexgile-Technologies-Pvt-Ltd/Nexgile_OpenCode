/**
 * ACC-2: connecting an AI provider on the page where the agent misses one, so nobody leaves what they were doing for the settings.
 * The short form of the AI settings (`ConnectionDialog`) opens over the page; what is saved there becomes the organisation's default
 * connection (`PUT …/ai-policy` with the version just read, read again once on 409 `version_conflict`), and a line over the page says
 * what the provider answered to its key (`checkWords`). Used by the agent's setup card
 * and by every refusal that says that the agent has no connection (`AgentMissesAi.tsx`).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { AiConnection, AiKeyCheck, PlatformClient } from '@nexgile/platform-client'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { toast } from '@/lib/host-toast'
import { checkWords } from '../../settings/ai-key-check'
import { codeOf, isHandledBySession } from '../../shell/errors'
import { partCode } from '../components/on-demand'

/** On every page that names the agent, but few people ever open it: fetched with the press (#2286). */
const formCode = partCode(() => import('../../settings/AiConnectionDialog'))

export type SetupClient = Pick<PlatformClient, 'call'>

/** A connection that reaches every workspace, so the agent could work on it if it were the default. */
export type UsableConnection = Pick<AiConnection, 'slug' | 'name'>

/** How long the page says what the provider answered. */
const SAID_MS = 15_000

/** How many of them are offered; the AI settings have the others. */
export const OFFERED_CONNECTIONS = 5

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

const couldBeDefault = (all: readonly AiConnection[]): readonly UsableConnection[] => all.filter((one) => one.workspaceScope === 'all')

/** The connections that are there already and could be the default, while the agent has none (`asked`); empty until they are read, or without the list. */
function useUsableConnections(client: SetupClient, orgId: string, asked: boolean) {
  const [usable, setUsable] = useState<readonly UsableConnection[]>([])
  useEffect(() => {
    if (!asked) return
    let current = true
    client
      .call('ai.connections.list', { params: { orgId } })
      .then(list => { if (current) setUsable(couldBeDefault(list.items)) })
      .catch(() => undefined)
    return () => { current = false }
  }, [client, orgId, asked])
  return [usable, setUsable] as const
}

export interface ConnectAi {
  busy: boolean
  /** An i18n key: what went wrong. */
  problem: string | null
  /** Those that are there already, when only the default is missing. */
  usable: readonly UsableConnection[]
  /** Opens the short form; `from` gets the focus back. Pressed before the page knew of a connection that is there already, it offers that one. */
  onSetUp(from: HTMLButtonElement): void
  /** Makes a connection that is there the default. */
  onUse(slug: string): void
  /** The form while it is open. It stands at the end of the page, so it may be rendered inside another form or dialog. */
  dialog: ReactNode
}

/** `isMissing`: there is no default connection. `onChanged`: something was saved, so the page asks again; `isDefault` once the agent has it. `onOffered`: a press offered what is there instead of the form. */
export function useConnectAi(client: SetupClient, orgId: string, { isMissing, onChanged, onOffered }: { isMissing: boolean; onChanged(isDefault: boolean): Promise<unknown>; onOffered?(): void }): ConnectAi {
  const [dialog, setDialog] = useState<{ takenSlugs: string[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const alive = useRef(true)
  const setupButton = useRef<HTMLButtonElement | null>(null)
  const { t } = useTranslation()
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

  const [usable, setUsable] = useUsableConnections(client, orgId, isMissing)
  const offered = useRef(onOffered)
  offered.current = onOffered

  const onSetUp = useCallback((from: HTMLButtonElement) => {
    if (busy) return
    const buttons = from.parentElement
    setupButton.current = from
    setBusy(true)
    setProblem(null)
    void Promise.all([client.call('ai.connections.list', { params: { orgId } }), formCode.load()])
      .then(([list]) => {
        if (!alive.current) return
        const there = isMissing && usable.length === 0 ? couldBeDefault(list.items) : []
        if (there.length === 0) return setDialog({ takenSlugs: list.items.map((c) => c.slug) })
        setupButton.current = null
        setUsable(there)
        offered.current?.()
        focusSoon(() => buttons?.querySelector<HTMLElement>('button:not(:disabled, [aria-disabled="true"])'))
      })
      .catch((error: unknown) => {
        if (alive.current && !isHandledBySession(error)) setProblem('specs.agent.setup.loadFailed')
      })
      .finally(() => {
        if (alive.current) setBusy(false)
      })
  }, [busy, client, orgId, isMissing, usable, setUsable])

  const onUse = useCallback(
    (slug: string) => {
      setDialog(null)
      setBusy(true)
      setProblem(null)
      void makeDefaultConnection(client, orgId, slug)
        .then(() => true, (error: unknown) => {
          if (alive.current && !isHandledBySession(error)) setProblem('specs.agent.setup.defaultFailed')
          return false
        })
        .then(onChanged)
        .finally(() => {
          if (alive.current) setBusy(false)
        })
    },
    [client, onChanged, orgId],
  )
  const onSaved = useCallback(
    (connection: AiConnection, _mode: 'add' | 'edit', check: AiKeyCheck | null) => {
      onUse(connection.slug)
      const words = checkWords(t, connection.name, check)
      if (words) toast(words, { id: 'ai-key-check', duration: SAID_MS })
    },
    [onUse, t],
  )

  return {
    busy,
    problem,
    usable,
    onSetUp,
    onUse,
    dialog: dialog && formCode.there && <formCode.there.ConnectionDialog takenSlugs={dialog.takenSlugs} onSaved={onSaved} onReload={async () => null} onClose={() => setDialog(null)} />,
  }
}
