/**
 * The texts of a scope that hold what looks like a credential, for the check before a freeze: a release with such a text
 * can never be downloaded (422 `secret_in_export`), because a frozen text cannot change. The look is the download's
 * own (`secretsOfDocument` over the file as the zip would hold it), so both say the same line. No part of a text leaves.
 */
import type { OrgTx } from '@nexgile/db'
import type { ReleaseCheck, ReleaseScope } from '@nexgile/platform-client'
import { secretsOfDocument } from '../design-docs/document-secrets.ts'
import { projectDocumentText, type SpecDocumentKind } from '../repo-sync/layout.ts'
import { checkScope, scopeTables } from './scope.ts'

/** Texts read at once: a project of 300 documents does not stand in the memory as a whole. */
const PER_READ = 50
const FIRST = 5
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve))

export async function secretsInScope(tx: OrgTx, projectId: string, scope: ReleaseScope): Promise<ReleaseCheck['secrets']> {
  const out: ReleaseCheck['secrets'] = { documents: 0, first: [] }
  let after: string | null = null
  for (;;) {
    const rows: Array<{ id: string; kind: SpecDocumentKind; name: string | null; title: string; markdown: string; specId: string | null; specTitle: string | null }> = await tx.named('specs.releases.check_texts')`
      ${scopeTables(tx, projectId, scope)}
      select d.id, d.kind, d.name, d.title, t.markdown, s.id as "specId", s.title as "specTitle"
      from scope_documents d join spec_documents t on t.org_id = ${tx.orgId} and t.id = d.id left join scope_specs s on s.id = d.spec_id
      where ${after}::uuid is null or d.id > ${after}::uuid order by d.id limit ${PER_READ}`
    for (const d of rows) {
      const found = secretsOfDocument(projectDocumentText({ kind: d.kind, name: d.name, markdown: d.markdown }))[0]
      if (!found) continue
      out.documents++
      if (out.first.length < FIRST) out.first.push({ documentId: d.id, title: d.title, spec: d.specId ? { id: d.specId, title: d.specTitle! } : null, line: found.line ?? null, kind: found.label })
    }
    if (rows.length < PER_READ) return out
    after = rows.at(-1)!.id
    await breathe()
  }
}

/** What the scope holds now, what a freeze of it would warn about, and what would keep the release from being downloaded. */
export async function checkRelease(tx: OrgTx, projectId: string, scope: ReleaseScope): Promise<ReleaseCheck> {
  return { ...(await checkScope(tx, projectId, scope)), secrets: await secretsInScope(tx, projectId, scope) }
}
