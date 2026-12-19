/**
 * Mentions inside documents (DOC-4): what `@` puts in a document, read back from its Markdown. A mention is an
 * ordinary Markdown link, so the repository, GitHub and the desktop app read it as one, and the codec keeps it byte
 * for byte like any other link (no node or mark of its own):
 *
 * - a document, or one heading of it: the relative link to the document's file that SPC-09's links already read
 *   (`../checkout/requirements.md`, `../checkout/requirements.md#session-timeout`), with the document's title (or the
 *   heading's text) as its text;
 * - a work item, a knowledge file, a feedback item or a theme: a link to the item's address in the web app, with the
 *   item's key (the file's name) as its text:
 *
 *     [NEX-41](https://app.example.com/o/acme/specs/NEX/items/NEX-41)
 *     [FB-7](https://app.example.com/o/acme/specs/NEX/feedback/FB-7)
 *     [THM-2](https://app.example.com/o/acme/specs/NEX/feedback/themes/THM-2)
 *     [interviews.pdf](https://app.example.com/o/acme/specs/NEX/knowledge?file=0191…)
 *
 * - a component or model of the project's registry (DOC-3, typed with `#`): a link to its page, with `#` and its name as
 *   its text:
 *
 *     [#BillingService](https://app.example.com/o/acme/specs/NEX/design/components/BillingService)
 *
 * `parseItemMention` reads an address of the last kind back (any host: a document written on one deployment and read
 * on another keeps its mentions); whether it names something of the document's own organisation and project is the
 * reader's question (the service compares the slug and the key). Pure and browser-safe.
 */

import { DESIGN_BLOCK_NAME_PATTERN } from '@nexgile/spec-model/design-blocks'

/** What an item mention can name. */
export const ITEM_MENTION_KINDS = ['work_item', 'knowledge', 'feedback', 'theme', 'component'] as const
export type ItemMentionKind = (typeof ITEM_MENTION_KINDS)[number]

/** An item mention read from a link's address. */
export interface ItemMention {
  kind: ItemMentionKind
  /** The organisation's slug in the address. */
  orgSlug: string
  /** The project's key in the address. */
  projectKey: string
  /** The item's key (`NEX-41`, `FB-7`, `THM-2`), the knowledge file's id or the component's name as written. */
  ref: string
}

/** The patterns of the parts (the platform client's own; a test keeps them equal). */
export const MENTION_PATTERNS = {
  component: DESIGN_BLOCK_NAME_PATTERN,
  orgSlug: /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/,
  projectKey: /^[A-Z][A-Z0-9]{1,5}$/,
  workItem: /^[A-Z][A-Z0-9]{1,5}-\d{1,6}$/,
  feedback: /^FB-[1-9][0-9]{0,8}$/,
  theme: /^THM-[1-9][0-9]{0,8}$/,
  uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
} as const

/** The longest address read as a mention (a stored link is at most 2,048 characters). */
const MAX_HREF = 2048

function decoded(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/** The item a link's address names, or null when it is not an item mention (see the file comment). */
export function parseItemMention(href: string): ItemMention | null {
  if (typeof href !== 'string' || href.length > MAX_HREF || !/^https?:\/\//i.test(href)) return null
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  const parts = url.pathname.split('/').slice(1)
  if (parts.at(-1) === '') parts.pop()
  const segments = parts.map(decoded)
  if (segments.some((s) => s === null)) return null
  const [o, orgSlug, specs, projectKey, area, ...rest] = segments as string[]
  if (o !== 'o' || specs !== 'specs' || !orgSlug || !projectKey) return null
  if (!MENTION_PATTERNS.orgSlug.test(orgSlug) || !MENTION_PATTERNS.projectKey.test(projectKey)) return null
  const at = (kind: ItemMentionKind, ref: string): ItemMention => ({ kind, orgSlug, projectKey, ref })
  if (area === 'items' && rest.length === 1) {
    const key = rest[0]!
    if (!MENTION_PATTERNS.workItem.test(key) || !key.startsWith(`${projectKey}-`)) return null
    // `NEX-041` is NEX-41 (the web app reads the number); `NEX-0` is no item
    const number = Number(key.slice(projectKey.length + 1))
    return number >= 1 ? at('work_item', `${projectKey}-${number}`) : null
  }
  if (area === 'feedback' && rest.length === 1) return MENTION_PATTERNS.feedback.test(rest[0]!) ? at('feedback', rest[0]!) : null
  if (area === 'feedback' && rest.length === 2 && rest[0] === 'themes') return MENTION_PATTERNS.theme.test(rest[1]!) ? at('theme', rest[1]!) : null
  if (area === 'design' && rest.length === 2 && rest[0] === 'components') {
    const name = rest[1]!.normalize('NFC')
    return MENTION_PATTERNS.component.test(name) ? at('component', name) : null
  }
  if (area === 'knowledge' && rest.length === 0) {
    const file = url.searchParams.get('file')?.toLowerCase() ?? ''
    return MENTION_PATTERNS.uuid.test(file) ? at('knowledge', file) : null
  }
  return null
}

/** The web app's address of an item, as `@` writes it (the inverse of `parseItemMention`). */
export function itemMentionHref(origin: string, mention: ItemMention): string {
  const base = `${origin.replace(/\/+$/, '')}/o/${encodeURIComponent(mention.orgSlug)}/specs/${encodeURIComponent(mention.projectKey)}`
  switch (mention.kind) {
    case 'work_item':
      return `${base}/items/${encodeURIComponent(mention.ref)}`
    case 'feedback':
      return `${base}/feedback/${encodeURIComponent(mention.ref)}`
    case 'theme':
      return `${base}/feedback/themes/${encodeURIComponent(mention.ref)}`
    case 'knowledge':
      return `${base}/knowledge?file=${encodeURIComponent(mention.ref)}`
    case 'component':
      return `${base}/design/components/${encodeURIComponent(mention.ref)}`
  }
}

/** The heading a relative link names (its `#fragment`, decoded), or null: none, or a line anchor (`#L10`, `#L10-L20`). */
export function headingOfHref(href: string): string | null {
  const hash = href.indexOf('#')
  if (hash < 0) return null
  const fragment = href.slice(hash + 1)
  if (fragment === '' || /^L\d{1,9}(?:-L\d{1,9})?$/.test(fragment)) return null
  return decoded(fragment)
}

/**
 * The text of a mention's link, as `@` puts it in the editor: one line, at most 200 characters. It goes into the
 * editor as text, so the codec escapes what Markdown would read otherwise.
 */
export function mentionLinkText(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return [...flat].length > 200 ? `${[...flat].slice(0, 199).join('')}…` : flat
}
