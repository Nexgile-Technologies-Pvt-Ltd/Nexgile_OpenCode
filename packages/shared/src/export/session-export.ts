/**
 * Export a chat as an offline HTML document (issue #4). The content is the
 * same as the Markdown export (issue #86): the HTML is that Markdown, rendered.
 * The desktop app prints the same HTML to PDF.
 */

import { sessionToMarkdown, type MarkdownExportOptions, type MarkdownExportSession } from '../sessions/markdown-export.ts';
import { exportBaseName, markdownToHtmlDocument } from './html-document.ts';

export interface SessionHtmlExport {
  html: string;
  /** Suggested file name without extension, e.g. "fix-the-login-bug" */
  baseName: string;
}

export function sessionToHtml(session: MarkdownExportSession, options: MarkdownExportOptions = {}): SessionHtmlExport {
  const exportedAt = options.exportedAt ?? new Date();
  const { markdown } = sessionToMarkdown(session, { ...options, exportedAt });
  const title = session.name?.trim() || 'Untitled chat';
  const html = markdownToHtmlDocument(markdown, {
    title,
    footer: `Exported from Nexgile Code on ${exportedAt.toISOString().slice(0, 10)}`,
  });
  return { html, baseName: exportBaseName(session.name, 'chat') };
}
