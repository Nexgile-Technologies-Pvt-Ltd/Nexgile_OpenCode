/** RPO-16: what a look reads of the features of some projects. */
import type { OrgTx } from '@nexgile/db'
import { featureRuleSectionOf } from '@nexgile/spec-model/feature-rules'
import { rulesWithValues } from '@nexgile/spec-model/rule-values'
import type { ScoredFeature } from './score.ts'

/** Pieces of code read for one feature. */
const PIECES = 20
/** What the language model reads of a feature: more says little about which capability it is, and takes longer. */
const OVERVIEW_CHARS = 700
const RULES_CHARS = 1_500

const cut = (text: string, max: number) => Array.from(text.slice(0, max * 2)).slice(0, max).join('')

/** What a feature document says before its rules: its overview, in whatever language its headings are. */
export function overviewOf(markdown: string): string {
  const lines: string[] = []
  for (const line of markdown.split('\n')) {
    if (featureRuleSectionOf(line)) break
    if (!/^\s{0,3}#{1,6}\s/.test(line)) lines.push(line.trim())
  }
  return lines.join(' ').replace(/\s+/g, ' ').trim()
}

/** A feature as the language model reads it. */
export const meaningText = (f: Pick<ScoredFeature, 'title' | 'overview' | 'rules'>): string => `${f.title}\n${cut(f.overview, OVERVIEW_CHARS)}\n${cut(f.rules.join('\n'), RULES_CHARS)}`.trim()

export const textKeyOf = (text: string): string => new Bun.CryptoHasher('sha256').update(text).digest('hex')

export type ReadFeature = Omit<ScoredFeature, 'vector'>

/** The live features of a project with their rules and the code these rest on. */
export async function featuresOf(tx: OrgTx, projectId: string): Promise<ReadFeature[]> {
  const documents = await tx.named('specs.comparisons.features')<{ id: string; title: string; markdown: string }>`
    select id, title, markdown from spec_documents
    where org_id = ${tx.orgId} and project_id = ${projectId} and spec_id is null and kind = 'feature' and deleted_at is null and retired_at is null order by id`
  const pieces = await tx.named('specs.comparisons.code')<{ documentId: string; lines: string }>`
    select document_id as "documentId", lines from (
      select r.document_id, x.lines, row_number() over (partition by r.document_id order by r.activated_at desc, r.id) as nth
      from requirement_source_code x join requirement_sources r on r.org_id = x.org_id and r.id = x.source_id
      where x.org_id = ${tx.orgId} and x.project_id = ${projectId} and x.lines is not null and r.kind = 'code' and r.removed_at is null and r.activated_at is not null and r.anchor_gone_at is null
    ) read where nth <= ${PIECES}`
  const codeOf = Map.groupBy(pieces, (p) => p.documentId)
  return documents.map(({ id, title, markdown }) => ({ id, title, overview: overviewOf(markdown), rules: rulesWithValues(markdown).map((r) => r.text), code: (codeOf.get(id) ?? []).map((p) => p.lines) }))
}
