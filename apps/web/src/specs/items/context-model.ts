/**
 * A work item's **Context** (WI-3): the words, addresses and order of its links to documents (a heading of one, or all
 * of it), knowledge files, feedback items and themes of its project, and of the picker that adds them. Pure, so the
 * section and its tests share it.
 */
import {
  WORK_ITEM_CONTEXT_KINDS,
  WORK_ITEM_LIMITS,
  type WorkItemContextKind,
  type WorkItemContextLink,
  type WorkItemContextTarget,
  type WorkItemContextTargetKind,
} from '@nexgile/platform-client'
import { codeOf } from '../../shell/errors'
import { feedbackItemPath, knowledgeFilePath, ownDocPath, specPartPath, specPath, themePath } from '../paths'
import { workItemProblem, type WorkItemProblem } from './errors'

/** The most links an item's Context holds (documents, knowledge files, feedback and themes together). */
export const CONTEXT_MAX = WORK_ITEM_LIMITS.contextLinksPerItem

/** The section's groups, in this order. */
export const CONTEXT_KIND_ORDER: readonly WorkItemContextKind[] = WORK_ITEM_CONTEXT_KINDS

/** The name of each kind (a group's heading, the picker's choice). */
export const CONTEXT_KIND_KEYS: Readonly<Record<WorkItemContextTargetKind, string>> = {
  document: 'specs.workItems.context.kinds.document',
  knowledge_file: 'specs.workItems.context.kinds.knowledge_file',
  feedback_item: 'specs.workItems.context.kinds.feedback_item',
  theme: 'specs.workItems.context.kinds.theme',
  spec: 'specs.workItems.context.kinds.spec',
}

/** A document kind's own name (`specs.workItems.context.documentKinds.*`). */
export const DOCUMENT_KIND_KEYS: Readonly<Record<string, string>> = {
  requirements: 'specs.workItems.context.documentKinds.requirements',
  bugfix: 'specs.workItems.context.documentKinds.bugfix',
  design: 'specs.workItems.context.documentKinds.design',
  tasks: 'specs.workItems.context.documentKinds.tasks',
  product: 'specs.workItems.context.documentKinds.product',
  steering: 'specs.workItems.context.documentKinds.steering',
  system_design: 'specs.workItems.context.documentKinds.system_design',
  contract: 'specs.workItems.context.documentKinds.contract',
}

/** The links of an item grouped by kind, in `CONTEXT_KIND_ORDER`, each group in the order the server gave. */
export function groupContext(links: readonly WorkItemContextLink[]): Array<{ kind: WorkItemContextKind; links: WorkItemContextLink[] }> {
  return CONTEXT_KIND_ORDER.map((kind) => ({ kind, links: links.filter((l) => l.kind === kind) })).filter((g) => g.links.length > 0)
}

type Linkable = Pick<WorkItemContextLink, 'kind' | 'key' | 'targetId'> & { document: WorkItemContextLink['document']; heading?: WorkItemContextLink['heading'] }

/**
 * Where a link leads in the app: a spec's document (at its heading: the editor goes to `#<slug>`), a product,
 * steering or system design document, a knowledge file's page, a feedback item or a theme. Null when it cannot
 * be named (a feedback item without its key).
 */
export function contextHref(orgSlug: string, projectKey: string, link: Linkable): string | null {
  switch (link.kind) {
    case 'document': {
      const d = link.document
      if (!d) return null
      const hash = link.heading && !link.heading.missing ? `#${encodeURIComponent(link.heading.slug)}` : ''
      if (d.specSlug) return `${specPartPath(orgSlug, projectKey, d.specSlug, { kind: d.kind, documentId: link.targetId }) ?? specPath(orgSlug, projectKey, d.specSlug)}${hash}`
      if (!d.name) return null
      return `${ownDocPath(orgSlug, projectKey, { kind: d.kind, name: d.name })}${hash}`
    }
    case 'knowledge_file':
      // the file's own page (its text, its sources and what links it)
      return knowledgeFilePath(orgSlug, projectKey, link.targetId)
    case 'feedback_item':
      return link.key ? feedbackItemPath(orgSlug, projectKey, link.key) : null
    case 'theme':
      return link.key ? themePath(orgSlug, projectKey, link.key) : null
  }
}

/** The words of a document: its spec's title and its kind ("Checkout: Requirements"), or its own title and kind. */
export function documentWords(document: NonNullable<WorkItemContextLink['document']>, title: string, t: (key: string) => string): string {
  const kind = DOCUMENT_KIND_KEYS[document.kind] ? t(DOCUMENT_KIND_KEYS[document.kind]!) : document.kind
  if (document.specTitle || document.specSlug) return `${document.specTitle ?? document.specSlug}: ${kind}`
  return title === kind ? title : `${title} (${kind})`
}

/** A picker row's words: a feedback item's or theme's key first, a document's spec and kind, a spec's title. */
export function targetWords(target: WorkItemContextTarget, t: (key: string) => string): string {
  if (target.kind === 'document' && target.document) return documentWords(target.document, target.title, t)
  if ((target.kind === 'feedback_item' || target.kind === 'theme') && target.key) return `${target.key} ${target.title}`
  return target.title
}

/** The words of a failed add or unlink: the Context's own limit, knowledge switched off, a target gone, or the item's. */
export function contextProblem(error: unknown): WorkItemProblem {
  const code = codeOf(error)
  if (code === 'limit_reached') return { key: 'specs.workItems.context.errors.limit', values: { max: CONTEXT_MAX } }
  if (code === 'feature_disabled') return { key: 'specs.workItems.context.errors.knowledgeOff' }
  if (code === 'validation_failed' || code === 'invalid_request') return { key: 'specs.workItems.context.errors.invalid' }
  if (code === 'not_found') return { key: 'specs.workItems.context.errors.gone', gone: true }
  return workItemProblem(error)
}

/** The kinds the "Add context" picker offers: knowledge files only while knowledge is on, feedback and themes only to who may read them. */
export function pickerKinds(knowledge: boolean, feedback = true): WorkItemContextKind[] {
  return CONTEXT_KIND_ORDER.filter((k) => (knowledge || k !== 'knowledge_file') && (feedback || (k !== 'feedback_item' && k !== 'theme')))
}
