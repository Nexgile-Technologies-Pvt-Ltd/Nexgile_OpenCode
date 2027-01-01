/**
 * DOC-4 in the web app, the parts without React or the editor: what a mention's chip says and where it leads, and the
 * link `@` writes for a chosen document, heading or item. A mention is an ordinary Markdown link
 * (`@nexgile/spec-editor/mentions`); a chip is drawn beside the link's text, so the document's Markdown never changes.
 */
import type { TFunction } from 'i18next'
import type { Backlink, DocumentMention, MentionTarget, MentionTargetKind } from '@nexgile/platform-client'
import { agentChatHeadingSlug } from '@nexgile/shared/specs/heading-slug'
import { plainHeading } from '@nexgile/spec-model/plain-heading'
import { designBlockNameKey } from '@nexgile/spec-model/design-blocks'
import { itemMentionHref, mentionLinkText, parseItemMention, type ItemMentionKind } from '@nexgile/spec-editor/mentions'
import { namesApart, tellTwins } from '../by-name'
import { STATUS_KEYS as WORK_ITEM_STATUS_KEYS } from '../items/model'
import { designComponentPath, feedbackItemPath, knowledgePath, ownDocPath, specPartPath, specPath, themePath, workItemPath } from '../paths'
import { BLOCK_KIND_KEYS, relativeLink } from './links-model'

/** The i18n key of each item kind's name (the picker's groups, the chip's name for screen readers). */
export const TARGET_KIND_KEYS: Record<MentionTargetKind, string> = {
  document: 'specs.mentions.kind.document',
  work_item: 'specs.mentions.kind.workItem',
  knowledge: 'specs.mentions.kind.knowledge',
  feedback: 'specs.mentions.kind.feedback',
  theme: 'specs.mentions.kind.theme',
  component: 'specs.mentions.kind.component',
}

/** What `@` offers, as its row says it: a document of a spec with the spec's title. */
export const targetName = (target: Pick<MentionTarget, 'kind' | 'title' | 'specTitle'>): string => (target.kind === 'document' && target.specTitle ? `${target.specTitle}: ${target.title}` : target.title)

/**
 * What tells a document or a knowledge file from another one of its name in the same list: the short name (of the spec, or of the
 * document), or the file where that is the same too, and that a file is the organisation's (`ofOrganisation`: its words). Whatever has a
 * key goes by that.
 */
export function tellTargetsApart(targets: readonly MentionTarget[], ofOrganisation: string): ReadonlyMap<MentionTarget, string> {
  const of = (kind: MentionTargetKind) => targets.filter((target) => target.kind === kind)
  return new Map([
    ...tellTwins(of('document'), targetName, [(d) => d.specSlug ?? d.documentName ?? '', (d) => d.path ?? ''], (d) => d.documentId),
    ...[...tellTwins(of('knowledge'), targetName, [(file) => (file.ofOrganisation ? ofOrganisation : '')], (file) => file.itemId ?? file.ref)].filter(([, tell]) => tell !== ''),
  ])
}

/** The documents that point at something, as their list names them: "Requirements (Checkout)", and two of one name told apart. */
export function backlinkNames(links: readonly Backlink[], t: TFunction): ReadonlyMap<string, string> {
  const nameOf = (link: Backlink) => (link.specTitle ? t('specs.designDocs.backlinks.inSpec', { title: link.title, spec: link.specTitle }) : link.title)
  return namesApart(links.map((link) => ({ ...link, id: link.documentId })), nameOf, (link) => link.specSlug ?? link.name ?? '')
}

/** The i18n key of an item's status, or null for a status this version does not know (shown as written). */
export function statusKey(kind: MentionTargetKind, status: string | null): string | null {
  if (status === null) return null
  switch (kind) {
    case 'work_item':
      return (WORK_ITEM_STATUS_KEYS as Record<string, string>)[status] ?? null
    case 'feedback':
      return ['new', 'triaged', 'planned', 'done', 'declined', 'duplicate'].includes(status) ? `specs.feedback.status.${status}` : null
    case 'theme':
      return ['open', 'planned', 'shipped', 'archived'].includes(status) ? `specs.feedback.themes.status.${status}` : null
    case 'knowledge':
      return ['uploading', 'processing', 'ready', 'refused', 'failed'].includes(status) ? `specs.knowledge.status.${status}` : null
    case 'component':
      return status === 'component' || status === 'model' || status === 'integration' ? BLOCK_KIND_KEYS[status] : null
    case 'document':
      return null
  }
}

type Translate = (key: string, values?: Record<string, unknown>) => string

/** A document's title with its spec's before it: "Requirements" alone does not say of what. An item's title as it is. */
const titleOfSpecPart = (title: string, specTitle: string | null | undefined): string => (specTitle ? `${specTitle}: ${title}` : title)
const mentionTitle = (m: DocumentMention): string | null => (m.title === null ? null : titleOfSpecPart(m.title, m.specTitle))

/** What a chip shows after the link's text: the title now and the status, or why the mention is broken. */
export function chipText(m: DocumentMention, t: Translate): string {
  if (m.notShared) return t('specs.knowledge.notShared.title')
  if (m.closed) return t(m.target === 'document' ? 'specs.areas.closed.document' : 'specs.areas.closed.item')
  if (!m.found) return t(m.target === 'document' && m.heading !== null ? 'specs.mentions.chip.headingMissing' : 'specs.mentions.chip.notFound')
  const status = statusKey(m.target, m.status)
  const parts = [mentionTitle(m), status ? t(status) : m.status].filter((p): p is string => Boolean(p))
  return parts.join(' · ')
}

/** Where a chip leads in the web app (a path of this organisation), or null when it leads nowhere. */
export function mentionPath(m: DocumentMention, orgSlug: string, projectKey: string): string | null {
  if (m.closed || m.notShared) return null
  if (m.target === 'document') {
    if (!m.documentId || !m.documentKind) return null
    const hash = m.heading ? `#${encodeURIComponent(m.heading)}` : ''
    if (m.specSlug) return `${specPartPath(orgSlug, projectKey, m.specSlug, { kind: m.documentKind, documentId: m.documentId }) ?? specPath(orgSlug, projectKey, m.specSlug)}${hash}`
    if (!m.documentName) return null
    return `${ownDocPath(orgSlug, projectKey, { kind: m.documentKind, name: m.documentName })}${hash}`
  }
  const item = parseItemMention(m.href)
  if (!item || !m.ref) return null
  // a component's page by its name as written (the stored ref is its lower-case key)
  return itemPath(item.kind, orgSlug, projectKey, item.kind === 'component' ? item.ref : m.ref)
}

function itemPath(kind: ItemMentionKind, orgSlug: string, projectKey: string, ref: string): string {
  switch (kind) {
    case 'work_item':
      return workItemPath(orgSlug, projectKey, ref)
    case 'feedback':
      return feedbackItemPath(orgSlug, projectKey, ref)
    case 'theme':
      return themePath(orgSlug, projectKey, ref)
    case 'knowledge':
      return `${knowledgePath(orgSlug, projectKey)}?file=${encodeURIComponent(ref)}`
    case 'component':
      return designComponentPath(orgSlug, projectKey, ref)
  }
}

/** A heading of a document, as the picker offers it. */
export interface PickedHeading {
  text: string
  slug: string
}

/** The link `@` writes for a chosen target (see the file comment): its address and its text. */
export function mentionLink(target: MentionTarget, at: { origin: string; orgSlug: string; projectKey: string; filePath: string | null }, heading?: PickedHeading | null): { href: string; text: string } | null {
  if (target.kind === 'document') {
    if (!target.path) return null
    const href = `${relativeLink(at.filePath, target.path)}${heading ? `#${encodeURIComponent(heading.slug)}` : ''}`
    const text = heading ? heading.text : titleOfSpecPart(target.title, target.specTitle)
    return { href, text: mentionLinkText(text) }
  }
  if (!target.ref) return null
  const href = itemMentionHref(at.origin, { kind: target.kind, orgSlug: at.orgSlug, projectKey: at.projectKey, ref: target.ref })
  // an item's key is its text (a knowledge file has none: its name; a component's is `#` and its name, DOC-3)
  return { href, text: mentionLinkText(target.kind === 'knowledge' ? target.title : target.kind === 'component' ? `#${target.ref}` : target.ref) }
}

/** The chip `@` knows at once for what it just wrote, until the service has read the document again. */
export function chipOfTarget(target: MentionTarget, link: { href: string }, heading?: PickedHeading | null): DocumentMention {
  // a component's chip says the document that defines it, and its ref is its name's key, as the service's (DOC-3)
  const component = target.kind === 'component'
  return {
    href: link.href,
    target: target.kind,
    ref: component && target.ref ? designBlockNameKey(target.ref) : target.ref,
    documentId: target.documentId,
    documentKind: target.documentKind,
    documentName: target.documentName,
    specSlug: target.specSlug,
    heading: heading?.slug ?? null,
    title: component ? (target.specTitle ?? target.title) : target.title,
    ...(target.kind === 'document' && target.specTitle ? { specTitle: target.specTitle } : {}),
    status: target.status,
    found: true,
  }
}

/**
 * What was typed after the `@` at `at`, up to the caret, before the picker took the keyboard: it opens a moment after the
 * `@`, and somebody who types fast is ahead of it. The picker searches it, and the choice takes its place too.
 */
export function typedAfterAt(text: string, at: number, caret: number): string {
  const typed = text[at] === '@' && caret > at + 1 ? text.slice(at + 1, caret) : ''
  return typed.includes('\n') ? '' : typed
}

/**
 * Whether `@` typed at `offset` of a block's text starts a mention: at the start of the block or after a space or an
 * opening bracket or quote, so an address (`ana@example.com`) never opens the picker. Chinese, Japanese and Thai put no
 * space before a word: there it starts one after any of their letters and marks ("见@").
 */
export function startsMention(textBefore: string): boolean {
  if (textBefore === '') return true
  return /[\s([{"'“‘\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{Script=Thai}\uff00-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]$/u.test(textBefore)
}

/**
 * Whether a letter typed after a `#` starts a component mention (DOC-3): the `#` where a mention can start, and the
 * letter a name can start with. `#12` (an issue number) and `C#` never open the picker; `# ` at the start of a line is
 * a heading.
 */
export function startsComponentMention(textBefore: string, typed: string): boolean {
  if (!textBefore.endsWith('#') || !/^\p{L}$/u.test(typed)) return false
  return startsMention(textBefore.slice(0, -1))
}

/**
 * The headings of a document's Markdown that `@` offers, in order, each slug once (the first heading with a slug is
 * the one a link to it reaches, as `headingPosition` finds it): ATX headings outside code fences and front matter.
 */
export function headingsOfMarkdown(markdown: string): PickedHeading[] {
  const out: PickedHeading[] = []
  const seen = new Set<string>()
  let fence: string | null = null
  const lines = markdown.split(/\r?\n/)
  let start = 0
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) start = end + 1
  }
  for (const line of lines.slice(start)) {
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(line)
    if (f) {
      if (fence === null) fence = f[1]![0]!
      else if (f[1]![0] === fence) fence = null
      continue
    }
    if (fence !== null) continue
    const h = /^\s{0,3}#{1,6}\s+(?:(?:#+\s*)?$|(?!\s)(.+?)(?<!\s)\s*(?:(?<!#)#+\s*)?$)/.exec(line)
    if (!h?.[1]) continue
    const text = plainHeading(h[1])
    const slug = agentChatHeadingSlug(h[1])
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    out.push({ text, slug })
  }
  return out
}
