/**
 * Where a knowledge file's original is (SRC-1), as the search's hits, the agents' tools and their prompts say it: the
 * source's name, the original's address, and whether the original is still there. A file a person added by hand has
 * none. An address the secret redaction changes (a signed link, a token in its query) is left out: a search's answer
 * and a prompt go further than the file's own page, which shows the address as the script gave it.
 */
import type { OrgTx } from '@nexgile/db'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import type { KnowledgeHit } from '@nexgile/platform-client'
import type { SpecAgentKnowledgeOrigin } from '@nexgile/spec-model'
import { textArray } from '../modules/oauth/clients.ts'

export type KnowledgeOrigin = SpecAgentKnowledgeOrigin

/** The origins of these files, by file id; a file without a source is not in the answer. */
export async function originsOf(tx: OrgTx, fileIds: readonly string[]): Promise<Map<string, KnowledgeOrigin>> {
  if (fileIds.length === 0) return new Map()
  const rows = await tx.named('knowledge.files.origins')<{ fileId: string; name: string; url: string | null; state: 'current' | 'withdrawn' }>`
    select f.id as "fileId", s.name, f.source_url as url, f.source_state as state
    from knowledge_files f join knowledge_sources s on s.org_id = f.org_id and s.id = f.source_id
    where f.org_id = ${tx.orgId} and f.id = any(${textArray([...new Set(fileIds)])}::uuid[])`
  return new Map(
    rows.map((r) => {
      const url = r.url !== null && redactSecretsInText(r.url) === r.url ? r.url : null
      return [r.fileId, { name: r.name, url, withdrawn: r.state === 'withdrawn' }] as const
    }),
  )
}

/** An origin as a hit and the agents' tools answer it; nothing for a file without one. */
export function originFields(origin: KnowledgeOrigin | null | undefined): Pick<KnowledgeHit, 'sourceName' | 'sourceUrl' | 'sourceState'> {
  if (!origin) return {}
  return { sourceName: origin.name, ...(origin.url !== null ? { sourceUrl: origin.url } : {}), sourceState: origin.withdrawn ? 'withdrawn' : 'current' }
}
