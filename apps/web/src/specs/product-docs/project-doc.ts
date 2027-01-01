/** What the page of a feature, a design, a product or steering page and a skill has to know of its kind: its words, its list, its address and its file. */
import type { ProjectDocumentSummary } from '@nexgile/platform-client'
import { featureFilePath } from '@nexgile/spec-model/features'
import { skillFilePath } from '@nexgile/spec-model/skills'
import { designDocPath, designPath, featurePath, featuresPath, productPath, projectDocPath, skillPath, skillsPath } from '../paths'

export const PROJECT_DOC_KIND_KEYS: Record<ProjectDocumentSummary['kind'], string> = {
  product: 'specs.productDocs.kind.product',
  steering: 'specs.productDocs.kind.steering',
  system_design: 'specs.productDocs.kind.systemDesign',
  skill: 'specs.productDocs.kind.skill',
  feature: 'specs.productDocs.kind.feature',
}

/** The project document kind listed under each tab: the Product tab's default list, system design, skills (SSK-1). */
export const TAB_KIND = { product: undefined, design: 'system_design', skills: 'skill', features: 'feature' } as const

export type ProjectDocTab = keyof typeof TAB_KIND

/** The page of a document under each tab. */
export const TAB_PATH: Record<ProjectDocTab, (orgSlug: string, key: string, name: string) => string> = { product: projectDocPath, design: designDocPath, skills: skillPath, features: featurePath }

/** The list that each tab shows. */
export const LIST_PATH: Record<ProjectDocTab, (orgSlug: string, key: string) => string> = { product: productPath, design: designPath, skills: skillsPath, features: featuresPath }

/** Where a document is exported, as the page shows it. */
export function projectDocFile(doc: Pick<ProjectDocumentSummary, 'kind' | 'name' | 'design'>): string {
  if (doc.design?.exportPath) return doc.design.exportPath
  if (doc.kind === 'feature') return featureFilePath(doc.name)
  return doc.kind === 'skill' ? skillFilePath(doc.name) : `${doc.name}.md`
}

export interface NamedDoc {
  id: string
  name: string
  /** What it was called before. */
  formerNames?: string[]
}

/** The most characters of a document's name. */
export const MOST_NAME = 64

/** The document that an address names: the one called `name` now, else the one that was called so before. */
export const docCalled = <T extends NamedDoc>(items: readonly T[], name: string): T | undefined => items.find(item => item.name === name) ?? items.find(item => item.formerNames?.includes(name))
