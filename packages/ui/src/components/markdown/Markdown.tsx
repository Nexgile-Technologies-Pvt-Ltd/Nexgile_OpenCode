import * as React from 'react'
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown'
import type { PluggableList } from 'unified'
import rehypeKatex from 'rehype-katex'
import rehypeRaw from 'rehype-raw'
import { rehypeRawHtmlPolicy } from './raw-html-policy'
import { hasRtlLetters, rehypeDirection } from './rehypeDirection'
import { createStreamFadeState, rehypeStreamFade, type StreamFadeState } from './rehypeStreamFade'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import 'katex/dist/katex.min.css'
import { fileNameOfPath } from '../../lib/file-name'
import { cn } from '../../lib/utils'
import { CodeBlock, InlineCode } from './CodeBlock'
import { MarkdownDiffBlock } from './MarkdownDiffBlock'
import { MarkdownJsonBlock } from './MarkdownJsonBlock'
import { MarkdownMermaidBlock } from './LazyMarkdownMermaidBlock'
import { isInlineVisualKind } from '@nexgile/shared/artifact-types/inline-visual'
import { MarkdownInlineVisualBlock } from './MarkdownInlineVisualBlock'
import { MarkdownDataAnswerBlock } from './MarkdownDataAnswerBlock'
import { MarkdownDataPageBlock } from './MarkdownDataPageBlock'
import { MarkdownDatatableBlock } from './MarkdownDatatableBlock'
import { MarkdownSpreadsheetBlock } from './MarkdownSpreadsheetBlock'
import { MarkdownHtmlBlock } from './MarkdownHtmlBlock'
import { MarkdownImageBlock } from './MarkdownImageBlock'
import { MarkdownLatexBlock } from './MarkdownLatexBlock'
import { MarkdownPdfBlock } from './LazyMarkdownPdfBlock'
import { MarkdownDocBlock } from './MarkdownDocBlock'
import { MarkdownDesignBlock, MarkdownSlidesBlock } from './MarkdownCanvasBlock'
import { MarkdownBlockPathContext } from './save-as-artifact'
import { MarkdownDashboardBlock } from './MarkdownDashboardBlock'
import { preprocessLinks } from './linkify'
import { describeFileLinkClick, resolveMarkdownLinkTarget, type FileOpenHandler } from './link-target'
import remarkCjkFriendly from './remarkCjkFriendly'
import remarkCollapsibleSections from './remarkCollapsibleSections'
import remarkHeadingIds from './remarkHeadingIds'
import type { AsTyped } from './remarkAsTyped'
import remarkLineBreaks from './remarkLineBreaks'
import remarkPlaceholderTags from './remarkPlaceholderTags'
import remarkSpecTaskMarkers, { SPEC_TASK_TAG_ATTRIBUTE, SPEC_TASK_TAG_ELEMENT } from './remarkSpecTaskMarkers'
import { SpecTaskTag, isSpecTaskTagKind } from './SpecTaskTag'
import remarkHiddenSigns, { HIDDEN_SIGN_ELEMENT, HIDDEN_SIGN_KIND, HIDDEN_SIGN_NUMBER } from './remarkHiddenSigns'
import { HiddenSign } from './HiddenSign'
import { TaskBox } from './TaskBox'
import { WideTable } from './WideTable'
import { CollapsibleSection } from './CollapsibleSection'
import { useCollapsibleMarkdown } from './CollapsibleMarkdownContext'
import { wrapWithSafeProxy } from './safe-components'
import { MARKDOWN_MATH_OPTIONS } from './math-options'
import { markdownUrlTransform } from './url-transform'
import { useMarkdownDirectory, useMarkdownLinks } from './MarkdownLinkScope'
import { MarkdownPicture, type MarkdownPictureProps } from './MarkdownPicture'

/**
 * Names of preview-block code-fence types that recursive `Markdown` callers
 * may want to suppress. Used by `MarkdownDocBlock` to prevent
 * `markdown-preview` self-recursion while leaving other preview blocks
 * (mermaid, datatable, …) intact.
 */
export type DisablablePreviewBlock =
  | 'markdown-preview'
  | 'html-preview'
  | 'pdf-preview'
  | 'image-preview'

/**
 * Render modes for markdown content:
 *
 * - 'terminal': Raw output with minimal formatting, control chars visible
 *   Best for: Debug output, raw logs, when you want to see exactly what's there
 *
 * - 'minimal': Clean rendering with syntax highlighting but no extra chrome
 *   Best for: Chat messages, inline content, when you want readability without clutter
 *
 * - 'full': Rich rendering with beautiful tables, styled code blocks, proper typography
 *   Best for: Documentation, long-form content, when presentation matters
 */
export type RenderMode = 'terminal' | 'minimal' | 'full'

export interface MarkdownProps {
  children: string
  /**
   * Render mode controlling formatting level
   * @default 'minimal'
   */
  mode?: RenderMode
  className?: string
  /**
   * Message ID for memoization (optional)
   * When provided, memoizes parsed blocks to avoid re-parsing during streaming
   */
  id?: string
  /**
   * Callback when a URL is clicked
   */
  onUrlClick?: (url: string, external?: boolean) => void
  /**
   * Callback when a file path is clicked; gets the click (link box, ⌥) as its second argument
   */
  onFileClick?: FileOpenHandler
  /**
   * Enable collapsible headings
   * Requires wrapping in CollapsibleMarkdownProvider
   * @default false
   */
  collapsible?: boolean
  /**
   * Hide expand button on first mermaid block (when message starts with mermaid)
   * Used in chat to avoid overlap with TurnCard's fullscreen button
   * @default true
   */
  hideFirstMermaidExpand?: boolean
  /**
   * Disable specific preview-block handlers for nested rendering.
   *
   * When a preview-block component renders user-supplied markdown through
   * `Markdown` again (e.g. `MarkdownDocBlock`), it can pass the names of the
   * preview-block types it wants to suppress to prevent infinite recursion.
   * Suppressed blocks fall through to the default `CodeBlock` renderer.
   *
   * Default behavior (prop omitted): all preview blocks are registered.
   */
  disablePreviewBlocks?: ReadonlySet<DisablablePreviewBlock>
  /**
   * A streaming answer: the words new since the last render fade in (rehypeStreamFade), as in
   * Claude's apps. Text the first render shows (a card mounted mid-stream) appears at once.
   */
  streamingFade?: boolean
  /**
   * Give every heading an id from its text, with this prefix (`remarkHeadingIds`), so a
   * contents list and in-document `#links` reach it. A doc artifact passes `doc-`.
   */
  headingIdPrefix?: string
  /**
   * An invalid Mermaid block shows its error above its source instead of only the source.
   * Doc artifacts turn it on (ART-17), so a broken diagram says why.
   */
  showMermaidErrors?: boolean
  /**
   * Whether HTML written in the text becomes elements (only those raw-html-policy.ts allows).
   * `false`: it shows as the text it is, as a person's own message does in Claude's apps (WEB-05:
   * a name or message holding `<img src=x onerror=…>` reads as typed, for every reader of the chat).
   * @default true
   */
  rawHtml?: boolean
  /** A single new line is shown as one, as chats do (`remarkLineBreaks`); a document joins the lines of a paragraph. */
  lineBreaks?: boolean
  /** For a person's own message (`AS_TYPED`): signs and spaces that they did not mean as Markdown stay. Given, and not known here: most pages show none. */
  asTyped?: AsTyped
}

/** Context for collapsible sections */
interface CollapsibleContext {
  collapsedSections: Set<string>
  toggleSection: (id: string) => void
}

/**
 * Create custom components based on render mode.
 *
 * @param firstMermaidCodeRef - Ref holding the code of the first mermaid block
 *   when the markdown message starts with a mermaid fence. Used to hide the
 *   inline expand button on that block (TurnCard's own fullscreen button
 *   occupies the same top-right position). A ref is used so the closure can
 *   read the latest value without adding content to the memo deps — that would
 *   cause component re-mounting on every streaming update.
 * @param hideFirstMermaidExpand - Whether to hide the expand button on the first
 *   mermaid block when the message starts with a mermaid fence. Defaults to true.
 */

/** A hast node's text, all of it. */
function hastText(node: unknown): string {
  if (!node || typeof node !== 'object') return ''
  const n = node as { type?: string; value?: unknown; children?: unknown[] }
  if (n.type === 'text' && typeof n.value === 'string') return n.value
  return Array.isArray(n.children) ? n.children.map(hastText).join('') : ''
}

/** The side that a table's text gives a column (`---:` for numbers); where it gives none, or the first side, the one where a line begins. */
function columnSide(style: React.CSSProperties | undefined): React.CSSProperties | undefined {
  return style?.textAlign === 'right' ? { textAlign: 'end' } : style?.textAlign === 'center' ? { textAlign: 'center' } : undefined
}

/**
 * A GFM table must have a header row, so a key/value table is written with an empty one
 * (`| | |`). That row says nothing and draws as an empty grey bar, so it is left out.
 */
export function isEmptyTableHead(node: unknown): boolean {
  return !!node && hastText(node).trim() === ''
}

/**
 * A table's words and inline code break only where they have to. Both wrap anywhere in a chat, so a long
 * token never widens a paragraph, but in a table that lets the column shrink to a letter or two:
 * a summary's File column of `agent_generated/architecture/diagrams/ARCH-001-….mmd` paths was
 * 47px wide, one or two letters a line, and a Service column read "socia / l- / grap / h-" beside an almost
 * empty one. The table scrolls sideways instead. Its cells start at the top of their row: a row is as high as
 * its longest cell, and centred text beside a long cell that is scrolled out of sight stood in an empty space.
 */
const TABLE_WRAP = 'wrap-break-word [&_.inline-code]:wrap-break-word'

function stableHash(input: string): string {
  let hash = 2166136261
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}

function createComponents(
  mode: RenderMode,
  onUrlClick?: (url: string, external?: boolean) => void,
  onFileClick?: FileOpenHandler,
  collapsibleContext?: CollapsibleContext | null,
  firstMermaidCodeRef?: React.RefObject<string | null>,
  hideFirstMermaidExpand: boolean = true,
  disablePreviewBlocks?: ReadonlySet<DisablablePreviewBlock>,
  showMermaidErrors: boolean = false,
): Partial<Components> {
  const isPreviewEnabled = (name: DisablablePreviewBlock) => !disablePreviewBlocks?.has(name)
  let blockIndex = 0
  const wrapBlock = (
    blockType: string,
    content: string,
    child: React.ReactNode,
    nodePosition?: { start?: { line?: number }; end?: { line?: number } },
  ) => {
    blockIndex += 1
    const startLine = nodePosition?.start?.line
    const endLine = nodePosition?.end?.line
    const path = startLine && endLine
      ? `line:${startLine}-${endLine}`
      : `idx:${blockIndex}`
    const blockId = `blk-${stableHash(`${blockType}|${path}|${content.slice(0, 240)}`)}`

    return (
      <div
        data-ca-block-type={blockType}
        data-ca-block-path={path}
        data-ca-block-id={blockId}
      >
        <MarkdownBlockPathContext.Provider value={path}>{child}</MarkdownBlockPathContext.Provider>
      </div>
    )
  }

  const baseComponents: Partial<Components> = {
    // Section wrapper for collapsible headings
    div: ({ node, children, ...props }) => {
      const sectionId = (props as Record<string, unknown>)['data-section-id'] as string | undefined
      const headingLevel = (props as Record<string, unknown>)['data-heading-level'] as number | undefined

      // If this is a collapsible section div and we have context
      if (sectionId && headingLevel && collapsibleContext) {
        return (
          <CollapsibleSection
            sectionId={sectionId}
            headingLevel={headingLevel}
            isCollapsed={collapsibleContext.collapsedSections.has(sectionId)}
            onToggle={collapsibleContext.toggleSection}
          >
            {children}
          </CollapsibleSection>
        )
      }

      // Regular div
      return <div {...props}>{children}</div>
    },
    // Links: Make clickable with callbacks.
    //
    // We sanitize the DOM `href` separately from the click-dispatch target:
    // - `safeHref` is what React puts on the `<a>` element. We pass `href`
    //   through `defaultUrlTransform`; any dangerous scheme
    //   (javascript:/data:/vbscript:/file:) is stripped to empty, in which case
    //   we omit the attribute entirely. That blocks middle-click and
    //   cmd-click escape routes (Electron's `setWindowOpenHandler` /
    //   `will-navigate` would otherwise bypass our React `onClick` and call
    //   `shell.openExternal` directly).
    // - The click handler still receives the ORIGINAL `href` and routes it
    //   through `resolveMarkdownLinkTarget` so file URLs land in `onFileClick`
    //   and blocked URLs surface a meaningful error via `onUrlClick` →
    //   `classifyExternalUrl`.
    a: ({ href, children }) => {
      const trimmedHref = href?.trim() ?? ''
      const sanitized = trimmedHref ? defaultUrlTransform(trimmedHref) : ''
      const safeHref = sanitized ? sanitized : undefined
      // The words of a document that this statement comes from, not a page to go to
      const target = trimmedHref ? resolveMarkdownLinkTarget(trimmedHref) : null
      const passageOf = target?.kind === 'file' && target.quote ? fileNameOfPath(target.path) : null

      const handleClick = (e: React.MouseEvent<HTMLAnchorElement> | React.KeyboardEvent<HTMLAnchorElement>) => {
        e.preventDefault()

        // Some AI outputs include raw HTML anchors with empty href but path text content.
        // Fallback to the anchor text when href is missing/empty.
        const fallbackText = React.Children.toArray(children)
          .map((child) => (typeof child === 'string' ? child : ''))
          .join('')
          .trim()

        const target = trimmedHref || fallbackText
        if (!target) return

        const resolvedTarget = resolveMarkdownLinkTarget(target)
        if (resolvedTarget.kind === 'file' && onFileClick) {
          // Enter has no pointer position: describe it as a keyboard activation (detail 0), so the
          // choices open at the link's first line.
          const click = 'clientY' in e
            ? describeFileLinkClick(e)
            : describeFileLinkClick({ currentTarget: e.currentTarget, detail: 0, clientY: 0, altKey: e.altKey })
          const { kind: _, path, ...place } = resolvedTarget
          onFileClick(path, { ...click, ...place })
        } else if (resolvedTarget.kind === 'url' && onUrlClick) {
          onUrlClick(resolvedTarget.url, e.ctrlKey || e.metaKey)
        }
      }

      // Without a DOM href (a file:// URL, a Windows path like C:\…) the anchor is still a link:
      // focusable, announced as one, and opened with Enter.
      const linkWithoutHref = safeHref
        ? {}
        : {
            role: 'link' as const,
            tabIndex: 0,
            onKeyDown: (e: React.KeyboardEvent<HTMLAnchorElement>) => {
              if (e.key === 'Enter') handleClick(e)
            },
          }

      return (
        <a
          href={safeHref}
          {...linkWithoutHref}
          onClick={handleClick}
          {...(passageOf ? { title: passageOf, 'data-passage': '' } : {})}
          {...(target?.kind === 'file' ? { 'data-opens-file': '' } : {})}
          className={cn('cursor-pointer text-accent underline decoration-accent/40 underline-offset-2 hover:decoration-current', passageOf && 'decoration-dotted decoration-accent')}
        >
          {children}
        </a>
      )
    },
    img: ({ src, alt, title, width, height }: MarkdownPictureProps) => <MarkdownPicture src={src} alt={alt} title={title} width={width} height={height} />,
    // `<picture><source srcset>`: the browser would fetch it past the question of `img`, which is drawn instead
    source: () => null,
    // A spec task's "optional" / "queued" / "in progress" label (remarkSpecTaskMarkers).
    [SPEC_TASK_TAG_ELEMENT]: (props: Record<string, unknown>) => {
      const kind = props[SPEC_TASK_TAG_ATTRIBUTE]
      return isSpecTaskTagKind(kind) ? <SpecTaskTag kind={kind} /> : null
    },
    // A value that a rule keeps from models (remarkHiddenSigns)
    [HIDDEN_SIGN_ELEMENT]: (props: Record<string, unknown>) => <HiddenSign kind={String(props[HIDDEN_SIGN_KIND])} number={String(props[HIDDEN_SIGN_NUMBER])} />,
  } as Partial<Components>

  // Terminal mode: minimal formatting
  if (mode === 'terminal') {
    return {
      ...baseComponents,
      // No special code handling - just monospace
      code: ({ children }) => (
        <code className="font-mono">{children}</code>
      ),
      pre: ({ children }) => (
        <pre className="font-mono whitespace-pre-wrap my-2">{children}</pre>
      ),
      // Minimal paragraph spacing
      p: ({ children, dir }) => <p dir={dir} className="my-1">{children}</p>,
      // Simple lists
      ul: ({ children, dir }) => <ul dir={dir} className="list-disc list-inside my-1">{children}</ul>,
      ol: ({ children, start, dir }) => <ol dir={dir} start={start} className="list-decimal list-inside my-1">{children}</ol>,
      li: ({ children }) => <li className="my-0.5">{children}</li>,
      // Plain tables
      table: ({ children, dir }) => (
        <table dir={dir} className="my-2 font-mono text-sm">{children}</table>
      ),
      th: ({ children, dir }) => <th dir={dir} className="text-start pe-4">{children}</th>,
      td: ({ children, dir }) => <td dir={dir} className="pe-4">{children}</td>,
    }
  }

  // Minimal mode: clean with syntax highlighting
  if (mode === 'minimal') {
    return {
      ...baseComponents,
      // Inline code
      code: ({ className, children, ...props }) => {
        const match = /language-([\w-]+)/.exec(className || '')
        const isBlock = 'node' in props && props.node?.position?.start.line !== props.node?.position?.end.line

        // Block code
        if (match || isBlock) {
          const code = String(children).replace(/\n$/, '')
          // Diff code blocks → pierre/diffs for a proper diff viewer
          if (match?.[1] === 'diff') {
            return wrapBlock('code', code, <MarkdownDiffBlock code={code} className="my-2" />, props.node?.position)
          }
          // JSON code blocks → interactive tree viewer
          if (match?.[1] === 'json') {
            return wrapBlock('code', code, <MarkdownJsonBlock code={code} className="my-2" />, props.node?.position)
          }
          // Datatable code blocks → sortable/filterable data table
          if (match?.[1] === 'datatable') {
            return wrapBlock('datatable', code, <MarkdownDatatableBlock code={code} className="my-2" />, props.node?.position)
          }
          // The card of an answer to a question about data (WIS-5)
          if (match?.[1] === 'data-answer') {
            return wrapBlock('data-answer', code, <MarkdownDataAnswerBlock code={code} className="my-2" />, props.node?.position)
          }
          // A page with such an answer that somebody kept (WIS-5)
          if (match?.[1] === 'data-page') {
            return wrapBlock('data-page', code, <MarkdownDataPageBlock code={code} className="my-2" />, props.node?.position)
          }
          // Spreadsheet code blocks → Excel-style grid
          if (match?.[1] === 'spreadsheet') {
            return wrapBlock('spreadsheet', code, <MarkdownSpreadsheetBlock code={code} className="my-2" />, props.node?.position)
          }
          // Slide decks and design canvases → rendered frames with presenter and export
          if (match?.[1] === 'slides') {
            return wrapBlock('slides', code, <MarkdownSlidesBlock code={code} className="my-2" />, props.node?.position)
          }
          if (match?.[1] === 'design') {
            return wrapBlock('design', code, <MarkdownDesignBlock code={code} className="my-2" />, props.node?.position)
          }
          // Inline visuals (ART-48): chart, table and timeline, one JSON object each
          if (match && isInlineVisualKind(match[1])) {
            return wrapBlock(match[1], code, <MarkdownInlineVisualBlock kind={match[1]} code={code} className="my-2" />, props.node?.position)
          }
          // Dashboards (a data artifact's KPIs, charts and tables)
          if (match?.[1] === 'dashboard') {
            return wrapBlock('dashboard', code, <MarkdownDashboardBlock code={code} className="my-2" />, props.node?.position)
          }
          // HTML preview blocks → sandboxed iframe
          if (match?.[1] === 'html-preview' && isPreviewEnabled('html-preview')) {
            return wrapBlock('html-preview', code, <MarkdownHtmlBlock code={code} className="my-2" />, props.node?.position)
          }
          // PDF preview blocks → inline first page with expand to full viewer
          if (match?.[1] === 'pdf-preview' && isPreviewEnabled('pdf-preview')) {
            return wrapBlock('pdf-preview', code, <MarkdownPdfBlock code={code} className="my-2" />, props.node?.position)
          }
          // Image preview blocks → inline image with expand to full viewer
          if (match?.[1] === 'image-preview' && isPreviewEnabled('image-preview')) {
            return wrapBlock('image-preview', code, <MarkdownImageBlock code={code} className="my-2" />, props.node?.position)
          }
          // Markdown preview blocks → inline rendered .md file
          if (match?.[1] === 'markdown-preview' && isPreviewEnabled('markdown-preview')) {
            return wrapBlock(
              'markdown-preview',
              code,
              <MarkdownDocBlock code={code} className="my-2" onUrlClick={onUrlClick} onFileClick={onFileClick} />,
              props.node?.position,
            )
          }
          // LaTeX/math code blocks → KaTeX rendered display math
          if (match?.[1] === 'latex' || match?.[1] === 'math') {
            return wrapBlock('latex', code, <MarkdownLatexBlock code={code} className="my-2" />, props.node?.position)
          }
          // Mermaid code blocks → zinc-styled SVG diagram.
          // Hide the inline expand button when the mermaid block is the first
          // content in the message — TurnCard's own fullscreen button occupies
          // the same top-right spot. Detection uses firstMermaidCodeRef (content
          // match) rather than AST line positions which are unreliable after
          // preprocessLinks transforms the markdown.
          if (match?.[1] === 'mermaid') {
            const isFirstBlock = hideFirstMermaidExpand &&
                                firstMermaidCodeRef?.current != null &&
                                code === firstMermaidCodeRef.current
            return wrapBlock(
              'mermaid',
              code,
              <MarkdownMermaidBlock code={code} className="my-2" showExpandButton={!isFirstBlock} showError={showMermaidErrors} />,
              props.node?.position,
            )
          }
          return wrapBlock('code', code, <CodeBlock code={code} language={match?.[1]} mode="full" className="my-2" />, props.node?.position)
        }

        // Inline code
        return <InlineCode>{children}</InlineCode>
      },
      pre: ({ children }) => <>{children}</>,
      // Comfortable paragraph spacing
      p: ({ children, dir }) => <p dir={dir} className="my-2 leading-relaxed">{children}</p>,
      // Styled lists - ul uses tighter spacing, ol uses standard for number alignment
      ul: ({ children, className, dir }) => (
        <ul dir={dir}
          className={cn(
            'my-2 space-y-1 ps-[16px] pe-2 list-disc marker:text-[var(--md-bullets)]',
            className?.includes('contains-task-list') && 'list-none ps-0 marker:content-none',
          )}
        >
          {children}
        </ul>
      ),
      ol: ({ children, className, start, dir }) => (
        <ol dir={dir} start={start} className={cn('my-2 space-y-1 ps-6 list-decimal', className)}>{children}</ol>
      ),
      li: ({ children, className }) => (
        <li className={cn(className?.includes('task-list-item') && 'list-none')}>{children}</li>
      ),
      input: ({ type, checked }) => {
        if (type === 'checkbox') {
          return <TaskBox checked={checked} className="me-2 rounded border-control align-middle" />
        }
        return <input type={type} />
      },
      // Clean tables
      table: ({ children, dir }) => (
        <WideTable className="my-3 overflow-x-auto">
          <table dir={dir} className={cn('min-w-full text-label-lg', TABLE_WRAP)}>{children}</table>
        </WideTable>
      ),
      thead: ({ children, node }) => (isEmptyTableHead(node) ? null : <thead className="border-b">{children}</thead>),
      th: ({ children, dir, style }) => (
        <th dir={dir} style={columnSide(style)} className="text-start py-2 px-3 font-semibold text-secondary">{children}</th>
      ),
      td: ({ children, dir, style }) => (
        <td dir={dir} style={columnSide(style)} className="py-2 px-3 align-top border-b border-subtle">{children}</td>
      ),
      // Headings - 16/24 (spec §7.4), differentiated by weight and spacing
      h1: ({ children, id, dir }) => <h1 dir={dir} id={id} className="font-sans text-copy-lg leading-6 font-bold mt-5 mb-3">{children}</h1>,
      h2: ({ children, id, dir }) => <h2 dir={dir} id={id} className="font-sans text-copy-lg leading-6 font-semibold mt-4 mb-2">{children}</h2>,
      h3: ({ children, id, dir }) => <h3 dir={dir} id={id} className="font-sans text-copy-lg leading-6 font-semibold mt-4 mb-1.5">{children}</h3>,
      // Blockquotes
      blockquote: ({ children, dir }) => (
        <blockquote dir={dir} className="border-s-2 border-strong ps-3 my-2 text-secondary italic">
          {children}
        </blockquote>
      ),
      // Horizontal rules
      hr: () => <hr className="my-4 border-border" />,
      // Strong/emphasis
      strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
      em: ({ children }) => <em className="italic">{children}</em>,
    }
  }

  // Full mode: rich styling
  return {
    ...baseComponents,
    // Full code blocks with copy button
    code: ({ className, children, ...props }) => {
      const match = /language-([\w-]+)/.exec(className || '')
      const isBlock = 'node' in props && props.node?.position?.start.line !== props.node?.position?.end.line

      if (match || isBlock) {
        const code = String(children).replace(/\n$/, '')
        // Diff code blocks → pierre/diffs for a proper diff viewer
        if (match?.[1] === 'diff') {
          return wrapBlock('code', code, <MarkdownDiffBlock code={code} className="my-2" />, props.node?.position)
        }
        // JSON code blocks → interactive tree viewer
        if (match?.[1] === 'json') {
          return wrapBlock('code', code, <MarkdownJsonBlock code={code} className="my-2" />, props.node?.position)
        }
        // Datatable code blocks → sortable/filterable data table
        if (match?.[1] === 'datatable') {
          return wrapBlock('datatable', code, <MarkdownDatatableBlock code={code} className="my-2" />, props.node?.position)
        }
        // The card of an answer to a question about data (WIS-5)
        if (match?.[1] === 'data-answer') {
          return wrapBlock('data-answer', code, <MarkdownDataAnswerBlock code={code} className="my-2" />, props.node?.position)
        }
        // A page with such an answer that somebody kept (WIS-5)
        if (match?.[1] === 'data-page') {
          return wrapBlock('data-page', code, <MarkdownDataPageBlock code={code} className="my-2" />, props.node?.position)
        }
        // Spreadsheet code blocks → Excel-style grid
        if (match?.[1] === 'spreadsheet') {
          return wrapBlock('spreadsheet', code, <MarkdownSpreadsheetBlock code={code} className="my-2" />, props.node?.position)
        }
        // Slide decks and design canvases → rendered frames with presenter and export
        if (match?.[1] === 'slides') {
          return wrapBlock('slides', code, <MarkdownSlidesBlock code={code} className="my-2" />, props.node?.position)
        }
        if (match?.[1] === 'design') {
          return wrapBlock('design', code, <MarkdownDesignBlock code={code} className="my-2" />, props.node?.position)
        }
        // Inline visuals (ART-48): chart, table and timeline, one JSON object each
        if (match && isInlineVisualKind(match[1])) {
          return wrapBlock(match[1], code, <MarkdownInlineVisualBlock kind={match[1]} code={code} className="my-2" />, props.node?.position)
        }
        // Dashboards (a data artifact's KPIs, charts and tables)
        if (match?.[1] === 'dashboard') {
          return wrapBlock('dashboard', code, <MarkdownDashboardBlock code={code} className="my-2" />, props.node?.position)
        }
        // HTML preview blocks → sandboxed iframe
        if (match?.[1] === 'html-preview' && isPreviewEnabled('html-preview')) {
          return wrapBlock('html-preview', code, <MarkdownHtmlBlock code={code} className="my-2" />, props.node?.position)
        }
        // PDF preview blocks → inline first page with expand to full viewer
        if (match?.[1] === 'pdf-preview' && isPreviewEnabled('pdf-preview')) {
          return wrapBlock('pdf-preview', code, <MarkdownPdfBlock code={code} className="my-2" />, props.node?.position)
        }
        // Image preview blocks → inline image with expand to full viewer
        if (match?.[1] === 'image-preview' && isPreviewEnabled('image-preview')) {
          return wrapBlock('image-preview', code, <MarkdownImageBlock code={code} className="my-2" />, props.node?.position)
        }
        // Markdown preview blocks → inline rendered .md file
        if (match?.[1] === 'markdown-preview' && isPreviewEnabled('markdown-preview')) {
          return wrapBlock(
            'markdown-preview',
            code,
            <MarkdownDocBlock code={code} className="my-2" onUrlClick={onUrlClick} onFileClick={onFileClick} />,
            props.node?.position,
          )
        }
        // LaTeX/math code blocks → KaTeX rendered display math
        if (match?.[1] === 'latex' || match?.[1] === 'math') {
          return wrapBlock('latex', code, <MarkdownLatexBlock code={code} className="my-2" />, props.node?.position)
        }
        // Mermaid code blocks → zinc-styled SVG diagram.
        // (Same first-block detection as minimal mode — see comment above.)
        if (match?.[1] === 'mermaid') {
          const isFirstBlock = hideFirstMermaidExpand &&
                              firstMermaidCodeRef?.current != null &&
                              code === firstMermaidCodeRef.current
          return wrapBlock(
            'mermaid',
            code,
            <MarkdownMermaidBlock code={code} className="my-2" showExpandButton={!isFirstBlock} showError={showMermaidErrors} />,
            props.node?.position,
          )
        }
        return wrapBlock('code', code, <CodeBlock code={code} language={match?.[1]} mode="full" className="my-2" />, props.node?.position)
      }

      return <InlineCode>{children}</InlineCode>
    },
    pre: ({ children }) => <>{children}</>,
    // Rich paragraph spacing
    p: ({ children, dir }) => <p dir={dir} className="my-3 leading-relaxed">{children}</p>,
    // Styled lists - ul uses tighter spacing, ol uses standard for number alignment
    ul: ({ children, className, dir }) => (
      <ul dir={dir}
        className={cn(
          'my-3 space-y-1.5 ps-[16px] pe-2 list-disc marker:text-[var(--md-bullets)]',
          className?.includes('contains-task-list') && 'list-none ps-0 marker:content-none',
        )}
      >
        {children}
      </ul>
    ),
    // A code block between two steps ends the list: the next step's list goes on with its own number
    ol: ({ children, className, start, dir }) => (
      <ol dir={dir} start={start} className={cn('my-3 space-y-1.5 ps-6 list-decimal', className)}>{children}</ol>
    ),
    li: ({ children, className }) => (
      <li className={cn('leading-relaxed', className?.includes('task-list-item') && 'list-none')}>{children}</li>
    ),
    // Beautiful tables
    table: ({ children, dir }) => (
      <WideTable className="my-4 overflow-x-auto rounded-md border">
        <table dir={dir} className={cn('min-w-full divide-y divide-border', TABLE_WRAP)}>{children}</table>
      </WideTable>
    ),
    thead: ({ children, node }) => (isEmptyTableHead(node) ? null : <thead className="bg-fill-hover">{children}</thead>),
    tbody: ({ children }) => <tbody className="divide-y divide-border">{children}</tbody>,
    th: ({ children, dir, style }) => (
      <th dir={dir} style={columnSide(style)} className="text-start py-3 px-4 font-semibold text-label-lg">{children}</th>
    ),
    td: ({ children, dir, style }) => (
      <td dir={dir} style={columnSide(style)} className="py-3 px-4 align-top text-label-lg">{children}</td>
    ),
    tr: ({ children }) => (
      <tr className="transition-colors duration-micro ease-out-subtle hover:bg-fill-hover hover:duration-instant">{children}</tr>
    ),
    // Rich headings - H1/H2 same size, differentiated by weight
    h1: ({ children, id, dir }) => (
      <h1 dir={dir} id={id} className="font-sans text-copy-lg leading-6 font-bold mt-7 mb-4">{children}</h1>
    ),
    h2: ({ children, id, dir }) => (
      <h2 dir={dir} id={id} className="font-sans text-copy-lg leading-6 font-semibold mt-6 mb-3">{children}</h2>
    ),
    h3: ({ children, id, dir }) => (
      <h3 dir={dir} id={id} className="font-sans text-copy leading-6 font-semibold mt-5 mb-3">{children}</h3>
    ),
    h4: ({ children, id, dir }) => (
      <h4 dir={dir} id={id} className="text-label-lg font-semibold mt-3 mb-1">{children}</h4>
    ),
    // Styled blockquotes
    blockquote: ({ children, dir }) => (
      <blockquote dir={dir} className="border-s-4 border-strong bg-fill-hover ps-4 pe-3 py-2 my-3 rounded-e-md">
        {children}
      </blockquote>
    ),
    // Task lists (GFM)
    input: ({ type, checked }) => {
      if (type === 'checkbox') {
        return <TaskBox checked={checked} className="me-2 rounded border-control" />
      }
      return <input type={type} />
    },
    // Horizontal rules
    hr: () => <hr className="my-6 border-border" />,
    // Strong/emphasis
    strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
    em: ({ children }) => <em className="italic">{children}</em>,
    del: ({ children }) => <del className="line-through text-tertiary">{children}</del>,
    // Handle unknown <markdown> tags that may come through rehype-raw
    // Type assertion needed because 'markdown' is not a standard HTML element
    markdown: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  } as Partial<Components>
}

/**
 * Markdown - Customizable markdown renderer with multiple render modes
 *
 * Features:
 * - Three render modes: terminal, minimal, full
 * - Syntax highlighting via Shiki
 * - GFM support (tables, task lists, strikethrough)
 * - Clickable links and file paths
 * - Memoization for streaming performance
 */
export function Markdown({
  children,
  mode = 'minimal',
  className,
  id,
  onUrlClick: explicitUrlClick,
  onFileClick: explicitFileClick,
  collapsible = false,
  hideFirstMermaidExpand = true,
  disablePreviewBlocks,
  streamingFade = false,
  headingIdPrefix,
  showMermaidErrors = false,
  rawHtml = true,
  lineBreaks = false,
  asTyped,
}: MarkdownProps) {
  const links = useMarkdownLinks()
  const onUrlClick = explicitUrlClick ?? links.onUrlClick
  const onFileClick = explicitFileClick ?? links.onFileClick
  const opensFiles = !!onFileClick
  const directory = useMarkdownDirectory()
  // Get collapsible context if enabled
  const collapsibleContext = useCollapsibleMarkdown()

  // Extract the first mermaid code block's content when the message starts
  // with a mermaid fence. Stored in a ref so createComponents can read it
  // without adding `children` to the memo deps (which would remount all
  // components on every streaming update, breaking internal state).
  const firstMermaidCodeRef = React.useRef<string | null>(null)
  const trimmed = children.trimStart()
  if (trimmed.startsWith('```mermaid')) {
    const m = trimmed.match(/^```mermaid\n([\s\S]*?)```/)
    firstMermaidCodeRef.current = m?.[1] ? m[1].replace(/\n$/, '') : null
  } else {
    firstMermaidCodeRef.current = null
  }

  const components = React.useMemo(
    () => wrapWithSafeProxy(createComponents(mode, onUrlClick, onFileClick, collapsible ? collapsibleContext : null, firstMermaidCodeRef, hideFirstMermaidExpand, disablePreviewBlocks, showMermaidErrors)),
    [mode, onUrlClick, onFileClick, collapsible, collapsibleContext, hideFirstMermaidExpand, disablePreviewBlocks, showMermaidErrors]
  )

  // Preprocess to convert raw URLs and file paths to markdown links
  const processedContent = React.useMemo(
    () => preprocessLinks(children, opensFiles, directory),
    [children, opensFiles, directory]
  )

  // Conditionally include the collapsible sections plugin.
  // IMPORTANT: Disable single-dollar inline math so currency like $2M–$4M
  // stays plain text. Math should use $$...$$ delimiters.
  const remarkPlugins = React.useMemo(
    () => {
      const mathPlugin: [typeof remarkMath, typeof MARKDOWN_MATH_OPTIONS] = [
        remarkMath,
        MARKDOWN_MATH_OPTIONS
      ]
      // Chinese, Japanese and Korean put no space around bold words: without the plugin `**注意：**每人` keeps its stars
      const plugins: PluggableList = [remarkGfm, remarkCjkFriendly, ...(asTyped ? [asTyped.remark] : []), remarkSpecTaskMarkers, mathPlugin, remarkPlaceholderTags, remarkHiddenSigns]
      if (headingIdPrefix !== undefined) plugins.push([remarkHeadingIds, { prefix: headingIdPrefix }])
      if (collapsible) plugins.push(remarkCollapsibleSections)
      if (lineBreaks) plugins.push(remarkLineBreaks)
      return plugins
    },
    [asTyped, collapsible, headingIdPrefix, lineBreaks]
  )

  // While an answer streams, what the previous render showed (rehypeStreamFade fades the rest in)
  const streamFadeRef = React.useRef<StreamFadeState | null>(null)
  if (!streamingFade) streamFadeRef.current = null
  else if (!streamFadeRef.current) streamFadeRef.current = createStreamFadeState()
  // Raw HTML becomes elements, then only the allowed ones stay (raw-html-policy.ts, WEB-10), then
  // KaTeX draws the formulas: its own output is never sanitised. Without `rawHtml`, react-markdown
  // turns the HTML into text
  const runsFromRight = React.useMemo(() => hasRtlLetters(processedContent), [processedContent])
  const rehypePlugins: PluggableList = [
    ...(rawHtml ? [rehypeRaw, [rehypeRawHtmlPolicy, { headingIdPrefix }] as PluggableList[number]] : []),
    rehypeKatex,
    ...(runsFromRight ? [rehypeDirection] : []),
    ...(asTyped ? [asTyped.rehype] : []),
    ...(streamFadeRef.current ? [[rehypeStreamFade, { state: streamFadeRef.current }] as PluggableList[number]] : []),
  ]

  return (
    <div className={cn('markdown-content', className)}>
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        components={components}
        urlTransform={markdownUrlTransform}
      >
        {processedContent}
      </ReactMarkdown>
    </div>
  )
}

/**
 * MemoizedMarkdown - Optimized for streaming scenarios
 *
 * Splits content into blocks and memoizes each block separately,
 * so only new/changed blocks re-render during streaming.
 */
export const MemoizedMarkdown = React.memo(
  Markdown,
  (prevProps, nextProps) => {
    if (prevProps.onFileClick !== nextProps.onFileClick || prevProps.onUrlClick !== nextProps.onUrlClick) return false
    // If id is provided, use it for memoization
    if (prevProps.id && nextProps.id) {
      return (
        prevProps.id === nextProps.id &&
        prevProps.children === nextProps.children &&
        prevProps.mode === nextProps.mode &&
        prevProps.disablePreviewBlocks === nextProps.disablePreviewBlocks &&
        prevProps.headingIdPrefix === nextProps.headingIdPrefix &&
        prevProps.showMermaidErrors === nextProps.showMermaidErrors &&
        prevProps.rawHtml === nextProps.rawHtml &&
        prevProps.lineBreaks === nextProps.lineBreaks &&
        prevProps.asTyped === nextProps.asTyped
      )
    }
    // Otherwise compare content and mode
    return (
      prevProps.children === nextProps.children &&
      prevProps.mode === nextProps.mode &&
      prevProps.disablePreviewBlocks === nextProps.disablePreviewBlocks &&
      prevProps.headingIdPrefix === nextProps.headingIdPrefix &&
      prevProps.showMermaidErrors === nextProps.showMermaidErrors &&
      prevProps.rawHtml === nextProps.rawHtml &&
      prevProps.lineBreaks === nextProps.lineBreaks &&
      prevProps.asTyped === nextProps.asTyped
    )
  }
)
MemoizedMarkdown.displayName = 'MemoizedMarkdown'

// Re-export for convenience
export { CodeBlock, InlineCode } from './CodeBlock'
export { CollapsibleMarkdownProvider } from './CollapsibleMarkdownContext'
