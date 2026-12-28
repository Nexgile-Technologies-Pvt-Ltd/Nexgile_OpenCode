import type { SpecDocumentContext } from '../editor/registries'
import { comparePairFor } from './history-model'
import { setVersionView, type VersionsClient } from './store'

/**
 * Shows in place of the text what changed since the newest version, or since the one before it where nobody wrote after the
 * newest. False: there is no version to compare with yet.
 */
export async function compareWithLast(client: VersionsClient, { orgId, documentId }: Pick<SpecDocumentContext, 'orgId' | 'documentId'>): Promise<boolean> {
  const params = { orgId, documentId }
  const [{ items }, { revision }] = await Promise.all([
    client.call('specs.versions.list', { params, query: { limit: 2 } }),
    client.call('specs.document.get', { params }),
  ])
  const pair = items[0] ? comparePairFor(items[0].id, items, revision) : null
  if (pair) setVersionView(documentId, { kind: 'compare', ...pair })
  return pair !== null
}
