/**
 * The other systems of the organisation that a project's agent may ask over MCP (docs/specs/other-systems.md): read again after
 * each change, whose answer has all of them.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ConnectedSystem, ConnectedSystems, MemberStanding, PlatformClient } from '@nexgile/platform-client'
import { useFlag } from '../../shell/flags'
import { canConnectPlaces } from './choose-model'

export type SystemsClient = Pick<PlatformClient, 'call'>

/** Whether an agent asks another system at all: neither of the two switches is off. */
export function useSystemsOffered(orgId: string): boolean {
  const connections = useFlag('specs.knowledge_connections', orgId)
  const systems = useFlag('specs.connected_systems', orgId)
  return connections && systems
}

/** Whether the person may connect one: an Owner or Admin of the organisation. */
export function useCanConnectSystems(org: MemberStanding & { orgId: string }): boolean {
  return useSystemsOffered(org.orgId) && canConnectPlaces(org)
}

export interface ProjectSystems {
  found: ConnectedSystems | null
  error: unknown
  load(): Promise<void>
  /** Lets the agent of the project ask there, or not any more. */
  choose(system: Pick<ConnectedSystem, 'id'>, on: boolean): Promise<void>
}

/** Those of one project; null: of none, for the project is not there yet. They are read again when `rights` change: the answer says whether the reader may choose. */
export function useProjectSystems(client: SystemsClient, orgId: string, projectId: string | null, rights = ''): ProjectSystems {
  const [found, setFound] = useState<{ projectId: string; systems: ConnectedSystems } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const latest = useRef(0)
  const read = useCallback(async (projectId: string, ask: () => Promise<ConnectedSystems>) => {
    const mine = ++latest.current
    const systems = await ask()
    if (mine === latest.current) setFound({ projectId, systems })
  }, [])
  const load = useCallback(async () => {
    if (projectId === null) return
    setError(null)
    try {
      await read(projectId, () => client.call('specs.systems.get', { params: { orgId, projectId } }))
    } catch (failed) {
      setError(failed)
    }
  }, [client, orgId, projectId, read])
  useEffect(() => {
    void load()
  }, [load, rights])
  const choose = async ({ id: connectionId }: Pick<ConnectedSystem, 'id'>, on: boolean) => {
    if (projectId !== null) await read(projectId, () => client.call('specs.systems.set', { params: { orgId, projectId, connectionId }, body: { on } }))
  }
  return { found: found?.projectId === projectId ? found.systems : null, error, load, choose }
}
