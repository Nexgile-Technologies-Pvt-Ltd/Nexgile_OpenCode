/**
 * Markdown component exports for @nexgile/ui
 */

export { Markdown, MemoizedMarkdown, type MarkdownProps, type RenderMode, type DisablablePreviewBlock } from './Markdown'
export { CodeBlock, InlineCode, type CodeBlockProps } from './CodeBlock'
export { TextWithCode } from './TextWithCode'
export { MermaidDiagramError, mermaidErrorLine, type MermaidDiagramErrorProps } from './MermaidDiagramError'
export { default as remarkHeadingIds, headingSlug, createHeadingSlugger } from './remarkHeadingIds'
export { RunCommandProvider, useRunCommand, type RunCommandHandler } from './RunCommandContext'
export {
  ChatSaveAsArtifactContext,
  MarkdownAnswerContext,
  MarkdownBlockSaveContext,
  SaveBlockAsArtifactAction,
  type ChatSaveAsArtifact,
  type SaveBlockRequest,
} from './save-as-artifact'
export { shellCommandFromBlock, consoleSnippetCommand } from './shell-command'
export { preprocessLinks, detectLinks, hasLinks } from './linkify'
export { describeFileLinkClick, type FileLinkClick, type FileOpenHandler } from './link-target'
export { CollapsibleSection } from './CollapsibleSection'
export { CollapsibleMarkdownProvider, useCollapsibleMarkdown } from './CollapsibleMarkdownContext'
export { MarkdownDatatableBlock, type MarkdownDatatableBlockProps } from './MarkdownDatatableBlock'
export { MarkdownSpreadsheetBlock, type MarkdownSpreadsheetBlockProps } from './MarkdownSpreadsheetBlock'
export { MarkdownImageBlock, type MarkdownImageBlockProps } from './MarkdownImageBlock'
export { MarkdownDocBlock, type MarkdownDocBlockProps } from './MarkdownDocBlock'
export { MarkdownSlidesBlock, MarkdownDesignBlock, type MarkdownCanvasBlockProps } from './MarkdownCanvasBlock'
export { MarkdownDashboardBlock, type MarkdownDashboardBlockProps } from './MarkdownDashboardBlock'
export {
  parseMarkdownPreviewSpec,
  normalizePreviewItems,
  type MarkdownPreviewItem,
  type MarkdownPreviewSpec,
} from './markdown-preview-helpers'
export { ImageCardStack, type ImageCardStackProps, type ImageCardStackItem } from './ImageCardStack'
// The rich editor is not exported here: import it from '@nexgile/ui/markdown/editor', lazily where the
// window does not open on it. Re-exported from this barrel, its stylesheet (tiptap-editor.css, a side
// effect) went into the stylesheet every window loads up front, even unused (rendererInitialCssKb, FND-02).
export { preserveUntouchedBlocks, splitMarkdownBlocks, type MarkdownBlock } from './markdown-roundtrip'
export { MarkdownFileScope, MarkdownLinkScope, useMarkdownDirectory, useMarkdownLinks } from './MarkdownLinkScope'
export { resolveMarkdownFilePath } from './link-target'
