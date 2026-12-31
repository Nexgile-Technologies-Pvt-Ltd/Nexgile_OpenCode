/**
 * WHL-7: the pages of the product itself (its problem, its people, its measures, its limits), which one answer writes before any feature of a product
 * without code, so that all branches take the same people, words and limits from them (docs/specs/recovery-runs.md, "A product without code").
 *
 * - They are the product documents of the starter set, by their names. The branch that writes them has their names in place of features (`AreaBranch.product`).
 * - One that the project does not have is proposed. In one that is there, also when it still holds nothing but its hints, the agent only suggests: a person
 *   may have begun it.
 * - One that somebody wrote is written by nobody else, and one whose name a deleted document keeps cannot be made.
 */
import type { OrgTx } from '@nexgile/db'
import type { SpecLanguage } from '@nexgile/spec-model/ears-languages'
import { projectDocNameOf, STARTER_PROJECT_DOCS } from '@nexgile/spec-model/project-docs'
import { hasOwnText, withoutFrontMatter } from '@nexgile/spec-model/starter-text'
import { starterTemplateType } from '@nexgile/spec-model/templates'
import { textArray } from '../../modules/oauth/clients.ts'
import { projectTemplateTexts } from '../templates.ts'
import { PRODUCT_STARTER_LINES } from '../where-to-begin.ts'
import { titleKey } from '../work-items/extract.ts'
import type { RunRow } from './store.ts'

const STARTERS = STARTER_PROJECT_DOCS.filter((d) => d.kind === 'product')
/** The names of the pages of a product, in the order in which they are written and read. */
export const PRODUCT_PAGES: readonly string[] = STARTERS.map((d) => d.name)

const TITLES: Readonly<Record<Exclude<SpecLanguage, 'en'>, Readonly<Record<string, string>>>> = {
  de: { problem: 'Problem und Ziele', users: 'Nutzer und Abläufe', measures: 'Woran wir den Erfolg messen', constraints: 'Vorgaben und was nicht dazugehört' },
  fr: { problem: 'Problème et objectifs', users: 'Utilisateurs et parcours', measures: 'Mesures de réussite', constraints: 'Contraintes et hors périmètre' },
}
/** What the page of the product with this name is called, in the language of the project's documents. */
export const productPageTitle = (name: string, language: SpecLanguage): string => (language === 'en' ? undefined : TITLES[language][name]) ?? STARTERS.find((d) => d.name === name)?.title ?? name

/** What the branch is called that writes them, where the others have the names of their features. */
export const PRODUCT_BRANCH: Readonly<Record<SpecLanguage, string>> = { en: 'The product itself', de: 'Das Produkt selbst', fr: 'Le produit lui-même' }

export interface ProductPageNow {
  name: string
  title: string
  documentId: string
  markdown: string
  /** Somebody wrote in it; false: it holds nothing but the hints that a new page begins with. */
  isWritten: boolean
  /** What an agent suggested there and nobody decided yet. */
  suggested: string | null
}

/** The product pages with these names that the project has and that were not made of a page of this run. */
export async function productPagesThere(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>, names: readonly string[] = PRODUCT_PAGES): Promise<ProductPageNow[]> {
  if (names.length === 0) return []
  const rows = await tx.named('specs.recovery.product_pages')<Omit<ProductPageNow, 'isWritten'>>`
    select d.name, d.title, d.id as "documentId", d.markdown,
      (select nullif(btrim(string_agg(s.after_text, E'\n\n' order by s.created_at, s.id)), '') from spec_suggestions s where s.org_id = d.org_id and s.document_id = d.id and s.source = 'agent' and s.status = 'pending') as suggested
    from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${run.projectId} and d.spec_id is null and d.kind = 'product' and d.name = any(${textArray(names)}::text[]) and d.deleted_at is null
      and not exists (select 1 from recovery_documents r where r.org_id = d.org_id and r.run_id = ${run.id} and r.document_id = d.id)
    order by array_position(${textArray(names)}::text[], d.name)`
  return rows.map((r) => ({ ...r, isWritten: hasOwnText(r.markdown, PRODUCT_STARTER_LINES) }))
}

/** The names among these whose page says something by now, whoever wrote it; the pages that the run itself wrote are not looked at. */
export async function productPagesSaid(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>, names: readonly string[] | undefined): Promise<ReadonlySet<string>> {
  return new Set((await productPagesThere(tx, run, names ?? [])).filter((p) => p.isWritten || p.suggested !== null).map((p) => p.name))
}

/** The pages that a run has to write before its features: neither written by a person, nor with a name that another document of the project keeps, also a deleted one. */
export async function productPagesToWrite(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>): Promise<string[]> {
  const said = await productPagesSaid(tx, run, PRODUCT_PAGES)
  const kept = await tx.named('specs.recovery.product_names_kept')<{ name: string }>`
    select name from spec_documents where org_id = ${tx.orgId} and project_id = ${run.projectId} and spec_id is null and name = any(${textArray(PRODUCT_PAGES)}::text[]) and (deleted_at is not null or kind <> 'product')`
  const taken = new Set(kept.map((r) => r.name))
  return PRODUCT_PAGES.filter((name) => !said.has(name) && !taken.has(name))
}

/** How many pages of the product are to be written before the features that somebody approves now: none once a branch writes them. */
export async function productPagesLeft(tx: OrgTx, run: Pick<RunRow, 'id' | 'projectId'>): Promise<number> {
  const begun = await tx.named('specs.recovery.product_branch')`select 1 from recovery_areas where org_id = ${tx.orgId} and run_id = ${run.id} and branch ? 'product' limit 1`
  return begun.length > 0 ? 0 : (await productPagesToWrite(tx, run)).length
}

/** The text of a page without its front matter and its title. */
export const productPageBody = (markdown: string): string => withoutFrontMatter(markdown).replace(/^\s*# [^\n]*(?:\n|$)/, '').trim()

/** What each page begins with in this project: its headings with their hints, without the front matter and the title. */
export async function productPageTemplates(tx: OrgTx, projectId: string, names: readonly string[]): Promise<Map<string, string>> {
  const types = names.flatMap((name) => starterTemplateType(name) ?? [])
  const own = await projectTemplateTexts(tx, projectId, types)
  return new Map(
    names.map((name) => {
      const type = starterTemplateType(name)
      const text = (type && own.get(type)) ?? STARTERS.find((d) => d.name === name)?.markdown ?? ''
      return [name, productPageBody(text)]
    }),
  )
}

/** Which of these pages somebody means, by its name, or by its title in any language. */
export function productPageMeant(names: readonly string[], asked: { title: string; name?: string | undefined }): string | null {
  const isTitle = (name: string): boolean => (['en', 'de', 'fr'] as const).some((l) => titleKey(productPageTitle(name, l)) === titleKey(asked.title))
  return names.find((n) => n === asked.name) ?? names.find(isTitle) ?? names.find((n) => n === projectDocNameOf(asked.title)) ?? null
}
