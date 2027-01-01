/**
 * WLK-1: the language of what people added to a project, when its documents are written in another one. A brief in German gave a product in English,
 * and nobody had said so before the pages were there. The home, Knowledge and the start of a run over the whole product say it, with the way to change it.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecWorkflowView } from '@nexgile/platform-client'
import { isSpecLanguage, proseLanguage, type SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { projectWritingStandard } from './templates.ts'

/**
 * `sources`: the language of most files of the project in Knowledge; without a file, or where nobody can tell, that of `texts`, which people wrote for the product
 * in the application. Null when it is the language of the documents too, and when nobody can tell.
 */
export async function otherLanguage(tx: OrgTx, projectId: string, texts: readonly string[] = []): Promise<NonNullable<SpecWorkflowView['language']> | null> {
  const [most] = await tx.named('specs.workflow_runs.language')<{ language: string | null }>`
    select coalesce(f.language, f.languages[1]) as language from knowledge_files f
    where f.org_id = ${tx.orgId} and f.project_id = ${projectId} and f.status = 'ready' and f.attached_to is null and f.deletion_id is null and f.withdrawn_at is null
    group by 1 order by count(*) desc, 1 limit 1`
  // a file in a language that no document can be written in says nothing against the one that is set
  const sources = most?.language ? (isSpecLanguage(most.language) ? most.language : null) : languageOfMost(texts)
  if (!sources) return null
  const { language: documents } = await projectWritingStandard(tx, projectId)
  return documents === sources ? null : { sources, documents }
}

/** The language with the most characters among `texts`; null when none of them says one. */
export function languageOfMost(texts: readonly string[]): SpecLanguage | null {
  const chars = new Map<SpecLanguage, number>()
  for (const text of texts) {
    const language = proseLanguage(text)
    if (language) chars.set(language, (chars.get(language) ?? 0) + text.length)
  }
  return [...chars].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null
}
