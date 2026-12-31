/**
 * WHL-7: the pages of features that the project has when a tree is made of its code (docs/specs/recovery-runs.md, "When the code comes
 * later"). A product that was planned here has them before a line of it is built: each stands in the tree where it stands in the
 * project, and what it requires is held against the code, which says what is built.
 *
 * Only pages of which no rule rests on lines of code are held against it: the others follow their code already, after each push.
 */
import type { OrgTx } from '@nexgile/db'
import { kindOfRule, parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import type { TreeFinding } from '@nexgile/spec-model/product-reading'
import { redactSecretsInText } from '@nexgile/shared/utils/redaction'
import { arrangeFeatures, liveFeatures } from '../feature-tree.ts'
import { uuidArray } from '../work-items/rules.ts'
import type { FoundThing } from './tree-places.ts'

/** A page that the project has, with its place in the project. */
export interface ProjectPage {
  /** The feature document. */
  id: string
  name: string
  places: string[]
  /** The page above it. */
  parentId: string | null
  code: string | null
  about: string
}

/** Folders that a prompt names of a page. */
const PLACES = 4

/** The pages of features, in the order of the project's tree, with where their code stands and what each is about. */
export async function pagesOfProject(tx: OrgTx, projectId: string): Promise<ProjectPage[]> {
  const features = arrangeFeatures(await liveFeatures(tx, projectId))
  if (features.length === 0) return []
  const facts = await tx.named('specs.recovery.page_facts')<{ id: string; letters: string | null; sentence: string | null; places: string[] | null }>`
    select d.id, coalesce(d.id_letters, case when d.depth_revision is null then substring(d.markdown from '(?n)^#+ +REQ-([A-Z][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)*)-[0-9]') end) as letters, d.opening_sentence as sentence,
      (select array_agg(distinct l.target_path order by l.target_path) from spec_document_links l where l.org_id = d.org_id and l.document_id = d.id and l.kind = 'code' and l.target_path is not null) as places
    from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(features.map((f) => f.id))}::uuid[])`
  const of = new Map(facts.map((f) => [f.id, f]))
  return features.map((f) => {
    const { letters = null, sentence = null, places = null } = of.get(f.id) ?? {}
    return { id: f.id, name: f.title, places: (places ?? []).slice(0, PLACES), parentId: f.treeParentId, code: letters, about: sentence === null ? '' : redactSecretsInText(sentence) }
  })
}

/** What a comparison reads of the pages: characters of one, of all together, and of one sentence. Of many pages it reads less of each, and never less than `least`. */
export const PAGE_LIMITS = { chars: 5_000, least: 1_200, all: 400_000, sentence: 300 } as const
/** Characters of one of so many pages. */
export const roomOfPage = (pages: number): number => Math.max(PAGE_LIMITS.least, Math.min(PAGE_LIMITS.chars, Math.floor(PAGE_LIMITS.all / Math.max(1, pages))))

/** The key of a requirement of a page: `P3R2`. */
const keyOf = (page: string, n: number): string => `${page}R${n}`
const pageOfKey = (id: string): string | null => /^(P\d+)R\d+$/.exec(id)?.[1] ?? null

const cut = (s: string): string => (s.length <= PAGE_LIMITS.sentence ? s : `${[...s].slice(0, PAGE_LIMITS.sentence - 1).join('').trimEnd()}…`)

/**
 * What a page requires, as findings: one for each requirement, with its criteria as what it says; rules that stand without a requirement
 * are one together. Of a long page each requirement has its first criteria. Pure.
 */
export function requiredByPage(page: { key: string; name: string }, markdown: string, chars: number = PAGE_LIMITS.chars): TreeFinding[] {
  const rules = parseFeatureRules(redactSecretsInText(markdown))
  const criteria = Map.groupBy(rules.filter((r) => r.of !== undefined), (r) => r.of!)
  const loose = rules.filter((r) => kindOfRule(r) === 'rule' && r.of === undefined)
  const groups = [
    ...rules.flatMap((r, i) => (kindOfRule(r) === 'requirement' ? [{ name: cut(r.text), says: (criteria.get(i) ?? []).map((c) => cut(c.text)) }] : [])),
    ...(loose.length > 0 ? [{ name: page.name, says: loose.map((r) => cut(r.text)) }] : []),
  ]
  let room = chars
  const shown = groups.map(() => [] as string[])
  const named = groups.map((g) => (room -= g.name.length) >= 0)
  for (let n = 0; room > 0 && groups.some((g, i) => named[i] && n < g.says.length); n++)
    for (const [i, g] of groups.entries()) if (named[i] && n < g.says.length && (room -= g.says[n]!.length) >= 0) shown[i]!.push(g.says[n]!)
  return groups.flatMap((g, i): TreeFinding[] => (named[i] ? [{ id: keyOf(page.key, i + 1), kind: 'feature', name: g.name, does: '', under: null, says: shown[i]!, code: null, document: page.name, page: page.key }] : []))
}

/** What these pages require, by their keys: those of which no rule rests on lines of code yet. `all`: how many pages the comparisons of the run read. */
export async function requiredByPages(tx: OrgTx, pages: ReadonlyArray<{ key: string; id: string; name: string }>, all = pages.length): Promise<Map<string, TreeFinding[]>> {
  if (pages.length === 0) return new Map()
  const rows = await tx.named('specs.recovery.pages_without_code')<{ id: string; markdown: string }>`
    select d.id, d.markdown from spec_documents d
    where d.org_id = ${tx.orgId} and d.id = any(${uuidArray(pages.map((p) => p.id))}::uuid[]) and d.kind = 'feature' and d.deleted_at is null and d.retired_at is null
      and not exists (select 1 from requirement_sources s where s.org_id = d.org_id and s.document_id = d.id and s.kind = 'code')`
  const texts = new Map(rows.map((r) => [r.id, r.markdown]))
  return new Map(pages.flatMap((p) => {
    const required = requiredByPage(p, texts.get(p.id) ?? '', roomOfPage(all))
    return required.length > 0 ? [[p.key, required] as const] : []
  }))
}

/** What the keys of requirements stand for in a tree: the page they are on. `ids`: the keys that differences name. */
export const thingsOfPages = (ids: Iterable<string | null>, pages: ReadonlyArray<{ key: string; id: string; name: string }>): FoundThing[] => {
  const byKey = new Map(pages.map((p) => [p.key, p]))
  return [...new Set(ids)].flatMap((id): FoundThing[] => {
    const page = id === null ? undefined : byKey.get(pageOfKey(id) ?? '')
    return id !== null && page ? [{ id, code: null, sources: [{ kind: 'page', id: page.id, title: page.name }] }] : []
  })
}
