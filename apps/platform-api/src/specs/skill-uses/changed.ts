/**
 * LRN-2: the copies of a skill that somebody of the project changed. A copy is compared with the words that it was made with: those of this
 * release where it holds that version, else those of the version in its history that brought them. A copy of the organisation's library is
 * compared with the bundle of its version. What cannot be told is not in the answer: a skill of the project itself, one of the library with more
 * files than its text.
 */
import type { OrgTx } from '@nexgile/db'
import { LIBRARY_SKILL_SOURCE_PREFIX } from '@nexgile/platform-client'
import { packLibraryBundle } from '@nexgile/shared/skills/library-bundle'
import { skillExportText } from '@nexgile/spec-model/skills'
import { isSameText } from '@nexgile/spec-model/skills/house-rules'
import { builtinVersionName, shippedSkillOf } from '../builtin-skills.ts'
import type { ProjectDocRow } from '../project-docs.ts'

type Copy = Pick<ProjectDocRow, 'id' | 'markdown' | 'skillSource' | 'skillSourceVersion'>

const encoder = new TextEncoder()
const uuids = (ids: readonly string[]) => `{${ids.join(',')}}`

export async function changedCopies(tx: OrgTx, docs: readonly Copy[]): Promise<Map<string, boolean>> {
  const changed = new Map<string, boolean>()
  const older: Copy[] = []
  const shared: Copy[] = []
  for (const doc of docs) {
    if (doc.skillSource === null) continue
    if (doc.skillSource.startsWith(LIBRARY_SKILL_SOURCE_PREFIX)) shared.push(doc)
    else {
      const shipped = shippedSkillOf(doc.skillSource)
      if (shipped?.version !== (doc.skillSourceVersion ?? 1)) older.push(doc)
      else changed.set(doc.id, !isSameBody(doc.markdown, shipped.markdown))
    }
  }
  if (older.length > 0) {
    const names = older.map((doc) => builtinVersionName(doc.skillSourceVersion ?? 1))
    const made = await tx.named('specs.skill_uses.made_with')<{ id: string; markdown: string }>`
      select distinct on (v.document_id) v.document_id as id, v.markdown
      from spec_document_versions v join unnest(${uuids(older.map((doc) => doc.id))}::uuid[], ${`{${names.map((n) => JSON.stringify(n)).join(',')}}`}::text[]) as d (id, name) on d.id = v.document_id
      where v.org_id = ${tx.orgId}
      order by v.document_id, (v.kind = 'import' and v.name = d.name) desc, v.created_at, v.id`
    for (const { id, markdown } of made) changed.set(id, !isSameBody(older.find((doc) => doc.id === id)!.markdown, markdown))
  }
  if (shared.length > 0) {
    const versions = await tx.named('specs.skill_uses.library_text')<{ id: string; name: string; sha256: string }>`
      select d.id, s.name, v.sha256
      from spec_documents d
      join library_skills s on s.org_id = d.org_id and d.skill_source = ${LIBRARY_SKILL_SOURCE_PREFIX} || s.id::text
      join library_skill_versions v on v.org_id = s.org_id and v.skill_id = s.id and v.version = coalesce(d.skill_source_version, 1) and v.file_count = 1
      where d.org_id = ${tx.orgId} and d.id = any(${uuids(shared.map((doc) => doc.id))}::uuid[])`
    for (const { id, name, sha256 } of versions) {
      const markdown = shared.find((doc) => doc.id === id)!.markdown
      const bundle = packLibraryBundle(name, [{ path: 'SKILL.md', bytes: encoder.encode(skillExportText(markdown, name)) }])
      changed.set(id, new Bun.CryptoHasher('sha256').update(bundle).digest('hex') !== sha256)
    }
  }
  return changed
}

/** The name in the first lines is the copy's own: it is not a change. Most copies are as they came, and need not be read to know it. */
const isSameBody = (a: string, b: string) => a === b || isSameText(skillExportText(a, 'skill'), skillExportText(b, 'skill'))
