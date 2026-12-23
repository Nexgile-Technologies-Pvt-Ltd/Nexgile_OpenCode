/** JSY-1.1 (#1087): the projects a connection may read: the ones an Admin named on it, or each one the account sees. */
import type { TrackerConnectionKind } from '@nexgile/platform-client'
import type { ConnectionConfig } from '../knowledge/connections/kinds.ts'
import type { TrackerProjectRef } from './client.ts'

export function mayReadProject(config: Pick<ConnectionConfig, 'places'>, project: Pick<TrackerProjectRef, 'externalId' | 'key'>): boolean {
  return config.places.length === 0 || config.places.some((p) => (p.id ? p.id === project.externalId : p.ref.toUpperCase() === project.key.toUpperCase()))
}

export const isTrackerRowKind = (kind: string): kind is TrackerConnectionKind => kind === 'jira_cloud' || kind === 'jira_datacenter'
