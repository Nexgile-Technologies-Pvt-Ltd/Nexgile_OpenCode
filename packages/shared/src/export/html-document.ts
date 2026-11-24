/**
 * Local export to self-contained HTML (issue #4, CW-21).
 *
 * Exports replace the upstream web viewer: a chat or a Page is written to a
 * file the user picks, and that file must open offline in any browser. Every
 * exported document therefore inlines its CSS (and, for interactive Pages, its
 * scripts) and carries a Content-Security-Policy that blocks all network
 * access, so an export can never load or send anything.
 */

import { Marked, type Tokens } from 'marked';

/** No network at all; inline styles, data: images and fonts only. */
export const EXPORT_CSP_NO_SCRIPTS =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; " +
  "connect-src 'none'; form-action 'none'; frame-src 'none'; base-uri 'none'";

/** Same as EXPORT_CSP_NO_SCRIPTS, but the document's own inline scripts may run (interactive Pages). */
export const EXPORT_CSP_INLINE_SCRIPTS = EXPORT_CSP_NO_SCRIPTS.replace("default-src 'none';", "default-src 'none'; script-src 'unsafe-inline';");

/**
 * The policy the viewer puts first in an html artifact's frame (ART-60): the same rules, plus the
 * bundled kit, which the app serves offline and an export inlines instead.
 */
export { ARTIFACT_FRAME_CSP } from '../artifacts/frame-policy.ts';

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** A file-system-safe base name (no extension) from a title. */
export function exportBaseName(title: string | undefined, fallback = 'export'): string {
  const base = (title ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return base || fallback;
}

/** The only raw HTML kept from Markdown: the collapsible tool-call blocks the chat export writes. */
const ALLOWED_HTML_BLOCK = /^(?:<details>\s*<summary>[^<]*<\/summary>|<\/details>)\s*$/;

const DOCUMENT_STYLE = `
:root { color-scheme: light dark; --fg: #1b1b1f; --bg: #ffffff; --muted: #5d5d66; --line: #e3e3e8; --code: #f4f4f6; --link: #1f6f4a; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececf1; --bg: #121214; --muted: #a0a0aa; --line: #2c2c31; --code: #1d1d21; --link: #6cc795; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 15px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 820px; margin: 0 auto; padding: 24px 16px 48px; overflow-wrap: anywhere; }
a { color: var(--link); }
h1 { font-size: 1.6em; line-height: 1.25; }
h2 { margin-top: 2em; padding-bottom: 4px; border-bottom: 1px solid var(--line); font-size: 1.15em; }
pre, code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.88em; }
pre { background: var(--code); padding: 12px; border-radius: 6px; overflow-x: auto; white-space: pre-wrap; }
:not(pre) > code { background: var(--code); padding: 1px 4px; border-radius: 4px; }
table { border-collapse: collapse; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--line); padding: 6px 10px; text-align: left; vertical-align: top; }
blockquote { margin: 0; padding-left: 12px; border-left: 3px solid var(--line); color: var(--muted); }
details { margin: 8px 0; padding: 6px 10px; border: 1px solid var(--line); border-radius: 6px; }
summary { cursor: pointer; color: var(--muted); }
img { max-width: 100%; }
footer { margin-top: 48px; color: var(--muted); font-size: 0.85em; }
@media print { body { background: #fff; color: #000; } details { break-inside: avoid; } details > * { display: block; } }
`;

export interface MarkdownDocumentOptions {
  title: string;
  /** Small print under the content, e.g. "Exported from Nexgile Code". */
  footer?: string;
}

/** Render Markdown to HTML. Raw HTML in the text is shown as text (except tool-call blocks). */
export function renderExportMarkdown(markdown: string): string {
  const marked = new Marked({ gfm: true, breaks: false });
  marked.use({
    renderer: {
      html(token: Tokens.HTML | Tokens.Tag) {
        const raw = token.raw ?? token.text ?? '';
        if (token.type === 'html' && 'block' in token && token.block && ALLOWED_HTML_BLOCK.test(raw.trim())) return raw;
        return escapeHtml(raw);
      },
      link({ href, title, tokens }: Tokens.Link) {
        const text = this.parser.parseInline(tokens);
        // Only web and mail links are kept clickable; anything else (javascript:, file:) is shown as text
        if (!/^(https?:|mailto:|#)/i.test(href ?? '')) return text;
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : '';
        return `<a href="${escapeHtml(href)}"${titleAttr} rel="noopener noreferrer">${text}</a>`;
      },
      image({ href, text }: Tokens.Image) {
        // Remote images would need the network; keep inline data images only
        if (/^data:image\//i.test(href ?? '')) return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text ?? '')}">`;
        return escapeHtml(text ? `[image: ${text}]` : '[image]');
      },
    },
  });
  return marked.parse(markdown, { async: false }) as string;
}

/** A complete, offline HTML document from Markdown. */
export function markdownToHtmlDocument(markdown: string, options: MarkdownDocumentOptions): string {
  const body = renderExportMarkdown(markdown);
  const footer = options.footer ? `\n<footer>${escapeHtml(options.footer)}</footer>` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP_NO_SCRIPTS}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Nexgile Code">
<title>${escapeHtml(options.title)}</title>
<style>${DOCUMENT_STYLE}</style>
</head>
<body>
<main>
${body}${footer}
</main>
</body>
</html>
`;
}
