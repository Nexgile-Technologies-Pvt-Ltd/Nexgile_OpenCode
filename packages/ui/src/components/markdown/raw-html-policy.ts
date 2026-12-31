/**
 * What raw HTML in Markdown may become (WEB-10 step 6, shared by the desktop and the web).
 *
 * `rehype-raw` turns HTML written in an answer, a document or a spec into elements. Without this
 * step every one of them reached the DOM: an `<iframe>`, a `<form>`, a `<style>` that hides the app,
 * a `<base>` or `<meta http-equiv="refresh">`. `rehypeRawHtmlPolicy` runs right after `rehypeRaw`
 * and before `rehypeKatex` (rehype-sanitize's README: sanitise after the last unsafe step, then
 * KaTeX), so KaTeX's own output is never cleaned.
 *
 * The schema is rehype-sanitize's GitHub default plus only what this pipeline itself makes and the
 * components map of `Markdown.tsx` reads:
 *
 * - the `markdown` wrapper some answers use, and the spec task tag (`remarkSpecTaskMarkers`);
 * - collapsible sections' `div` (`data-section-id`, `data-heading-level`, `markdown-section`);
 * - remark-math's `code.language-math.math-inline|math-display`, for rehype-katex;
 * - ids: GFM footnotes' (`user-content-…`, `footnote-label`) anywhere, and on `h1`…`h6` only the
 *   heading ids of `remarkHeadingIds` (those that start with `headingIdPrefix`, when the render has
 *   one), so a raw `id` cannot name an arbitrary element;
 * - a few inert formatting tags (`u`, `mark`, `small`, `abbr`, `caption`).
 *
 * Removed with their content: `script`, `style`, `link`, `meta`, `base`, `iframe`, `frame`,
 * `frameset`, `object`, `embed`, `applet`, `textarea`, `select`, `svg`, `math` (raw; KaTeX's comes
 * later), `template`, `noscript`, `title` and the other raw-text elements. Removed, keeping their
 * text: `form`, `button` and every other tag not listed. Every `on*` and `style` attribute is
 * dropped, and `name` too (DOM clobbering).
 *
 * URLs: the schema checks no protocol, because `Markdown.tsx`'s `urlTransform` and `a` component
 * already decide every URL attribute and keep file links (`C:\…`, `/Users/…`) working. On top of
 * them, a script URL (`javascript:`, `vbscript:`, a `data:` URL that is not an image), after the
 * clean-up the URL parser does (controls, spaces, tabs and newlines), is removed here, so no later
 * step can let one through. The one exception is an anchor's `href`: `Markdown.tsx`'s `a` component
 * is the only way an anchor is drawn, it writes `defaultUrlTransform(href)` (no script URL) into the
 * page and sends the original to `onUrlClick` on a click, which refuses it with "URL blocked
 * (javascript:)" as before. Without it the click would fall back to the link's text as a file name.
 */
import rehypeSanitize, { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize'
import type { Plugin } from 'unified'
import type { Element, Root } from 'hast'
import { HIDDEN_SIGN_ELEMENT } from './remarkHiddenSigns'
import { SPEC_TASK_TAG_ELEMENT } from './remarkSpecTaskMarkers'

export interface RawHtmlPolicyOptions {
  /** `Markdown`'s `headingIdPrefix`: heading ids that start with it are the pipeline's own. */
  headingIdPrefix?: string
}

/** Elements removed with everything inside them. */
export const REMOVED_WITH_CONTENT = [
  'script', 'style', 'link', 'meta', 'base', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet',
  'textarea', 'select', 'option', 'svg', 'math', 'template', 'noscript', 'noembed', 'noframes', 'title',
  'xmp', 'plaintext', 'portal', 'dialog',
] as const

/** Elements removed, their text kept (they are not in the allowed tag list). */
export const REMOVED_KEEPING_TEXT = ['form', 'button', 'label', 'fieldset', 'legend', 'output', 'video', 'audio', 'canvas'] as const

/** Inert formatting answers use, beyond GitHub's list. */
const EXTRA_TAGS = ['markdown', SPEC_TASK_TAG_ELEMENT, HIDDEN_SIGN_ELEMENT, 'u', 'mark', 'small', 'abbr', 'caption']

/** Global attributes of the default schema this policy does not allow (forms, DOM clobbering). */
const DROPPED_GLOBALS = new Set(['id', 'name', 'action', 'method', 'encType', 'acceptCharset', 'accept', 'accessKey'])

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

type AttributeList = NonNullable<SanitizeSchema['attributes']>[string]

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const

/**
 * The schema for one `Markdown` (its heading prefix decides which heading ids are its own). A
 * tag's own list wins over `'*'` in rehype-sanitize, so the headings' list repeats the footnote ids.
 */
export function rawHtmlSchema(options: RawHtmlPolicyOptions = {}): SanitizeSchema {
  const base = defaultSchema.attributes ?? {}
  const prefix = options.headingIdPrefix
  // GFM footnotes' ids (mdast-util-to-hast already gives them the `user-content-` prefix)
  const footnoteIds = [['id', /^user-content-/, 'footnote-label']] as AttributeList
  // The heading ids of remarkHeadingIds, when this render gives them: on headings only
  const headingIds: Record<string, AttributeList> = {}
  if (prefix !== undefined) {
    const pattern = prefix ? new RegExp(`^${escapeRegExp(prefix)}`) : /^/
    for (const tag of HEADINGS) headingIds[tag] = [...(base[tag] ?? []), ['id', pattern, /^user-content-/, 'footnote-label']] as AttributeList
  }

  return {
    ...defaultSchema,
    // No prefixing: the ids allowed above are already the pipeline's own
    clobber: [],
    clobberPrefix: '',
    tagNames: [...new Set([...(defaultSchema.tagNames ?? []), ...EXTRA_TAGS])].filter(
      tag => !(REMOVED_WITH_CONTENT as readonly string[]).includes(tag) && !(REMOVED_KEEPING_TEXT as readonly string[]).includes(tag),
    ),
    strip: [...REMOVED_WITH_CONTENT],
    attributes: {
      ...base,
      '*': [...(base['*'] ?? []).filter(attribute => !(typeof attribute === 'string' && DROPPED_GLOBALS.has(attribute))), ...footnoteIds],
      ...headingIds,
      code: [['className', /^language-./, 'math-inline', 'math-display']],
      div: [...(base.div ?? []), 'dataSectionId', 'dataHeadingLevel', ['className', 'markdown-section']],
      [SPEC_TASK_TAG_ELEMENT]: ['dataSpecTaskTag'],
      [HIDDEN_SIGN_ELEMENT]: ['dataHiddenKind', 'dataHiddenNumber'],
      markdown: [],
    },
    // URLs: Markdown.tsx's urlTransform and `a` component (file links, blocked schemes)
    protocols: {},
  }
}

/** The URL attributes the schema allows (rehype-sanitize's default `protocols` keys). */
const URL_PROPERTIES = ['href', 'src', 'cite', 'longDesc'] as const

/** `javascript:`, `vbscript:` or a `data:` URL that is not an image, as the URL parser reads it. */
export function isScriptUrl(value: string): boolean {
  // The URL parser drops leading controls and spaces and every tab and newline; drop them all
  const url = value.replace(/[\u0000-\u0020\u007f]/g, '').toLowerCase()
  return /^(?:javascript|vbscript|livescript):/.test(url) || (url.startsWith('data:') && !url.startsWith('data:image/'))
}

/** A plain walk: `unist-util-visit` costs about 1 ms on a 20 KB answer, this a few hundredths. */
function dropScriptUrls(node: Root | Element): void {
  if (node.type === 'element') {
    for (const property of URL_PROPERTIES) {
      // An anchor's href goes to the `a` component, which never puts a script URL in the page
      if (property === 'href' && node.tagName === 'a') continue
      const value = node.properties[property]
      if (typeof value === 'string' && isScriptUrl(value)) delete node.properties[property]
    }
  }
  for (const child of node.children) {
    if (child.type === 'element') dropScriptUrls(child)
  }
}

/** The rehype plugin: `[rehypeRaw, [rehypeRawHtmlPolicy, { headingIdPrefix }], rehypeKatex, …]`. */
export const rehypeRawHtmlPolicy: Plugin<[RawHtmlPolicyOptions?], Root> = function (options = {}) {
  const sanitize = (rehypeSanitize as unknown as (schema: SanitizeSchema) => (tree: Root) => Root)(rawHtmlSchema(options))
  return (tree: Root) => {
    const clean = sanitize(tree)
    dropScriptUrls(clean)
    return clean
  }
}
