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
import markedCjkFriendly from 'marked-cjk-friendly';
import { ARTIFACT_COLOR_TOKENS, ARTIFACT_FONT_FILES, artifactThemeCss } from '../artifacts/design-tokens.ts';
import { textDirection } from '../artifacts/text-direction.ts';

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
th, td { border: 1px solid var(--line); padding: 6px 10px; text-align: start; vertical-align: top; }
blockquote { margin: 0; padding-inline-start: 12px; border-inline-start: 3px solid var(--line); color: var(--muted); }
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

/** A heading the doc export gave an id, for its contents list. */
interface ExportHeading {
  depth: number;
  text: string;
  id: string;
}

/** The Markdown renderer every export uses; `onHeading` gives each heading an id (doc exports). */
function exportMarked(onHeading?: (depth: number, html: string) => string): Marked {
  const marked = new Marked({ gfm: true, breaks: false });
  // Bold words in Chinese, Japanese and Korean, which put no space around them, as the chat draws them
  marked.use(markedCjkFriendly());
  marked.use({
    renderer: {
      ...(onHeading && {
        heading({ tokens, depth }: Tokens.Heading) {
          const html = this.parser.parseInline(tokens);
          return `<h${depth} id="${escapeHtml(onHeading(depth, html))}">${html}</h${depth}>\n`;
        },
      }),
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
  return marked;
}

/**
 * The document's opening tag: English left to right, or, for a document written in a right-to-left
 * script, `dir="rtl"` and no language claimed (Arabic, Persian and Urdu share the script).
 */
function htmlOpenTag(markdown: string): string {
  return textDirection(markdown) === 'rtl' ? '<html dir="rtl">' : '<html lang="en">';
}

/** Render Markdown to HTML. Raw HTML in the text is shown as text (except tool-call blocks). */
export function renderExportMarkdown(markdown: string): string {
  return exportMarked().parse(markdown, { async: false }) as string;
}

/** A complete, offline HTML document from Markdown. */
export function markdownToHtmlDocument(markdown: string, options: MarkdownDocumentOptions): string {
  const body = renderExportMarkdown(markdown);
  const footer = options.footer ? `\n<footer>${escapeHtml(options.footer)}</footer>` : '';
  return `<!doctype html>
${htmlOpenTag(markdown)}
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

// ---------------------------------------------------------------------------
// A doc artifact's download: the viewer's look (ART-17), offline
// ---------------------------------------------------------------------------

/**
 * The faces the document look names (Fraunces, IBM Plex Sans and Mono), as kit links. The server
 * inlines them as `data:` fonts (`inlineArtifactKit`); a copy that is not inlined falls back to the
 * system faces, since the export's policy loads nothing.
 */
export const ARTIFACT_DOCUMENT_FONT_LINKS = ARTIFACT_FONT_FILES.map((file) => `<link rel="stylesheet" href="kit:${file}">`).join('\n');

/**
 * The doc viewer's page (`DocArtifactRenderer` and `artifact-renderers.css` in @nexgile/ui) for a
 * file of its own: the same tokens, faces, scale and reading column, the contents beside the page
 * on a wide window and in a fold-out list on a narrow one, light or dark as the reader's system is,
 * and always light on paper.
 */
const ARTIFACT_DOCUMENT_STYLE = `
* { box-sizing: border-box; }
html { background: var(--art-paper); -webkit-text-size-adjust: 100%; }
body.art-document { margin: 0; font-size: var(--art-size-3); line-height: 1.65; }
.doc-layout { padding: 40px clamp(20px, 5vw, 80px) 64px; }
.doc-paper { max-width: var(--art-measure); min-width: 0; margin-inline: auto; overflow-wrap: break-word; }
.doc-header { margin-bottom: 32px; }
.doc-header h1 { font: 600 var(--art-size-1) / 1.2 var(--art-font-display); letter-spacing: -0.01em; text-wrap: balance; margin: 0 0 12px; }
.doc-byline { margin: 0; font-size: var(--art-size-5); color: var(--art-ink-muted); }
.doc-body > p:first-child { font-size: 19px; line-height: 1.55; }
.doc-body p { margin: 0 0 16px; }
.doc-body h1, .doc-body h2, .doc-body h3, .doc-body h4, .doc-body h5, .doc-body h6 { color: var(--art-ink); text-wrap: balance; scroll-margin-top: 24px; }
.doc-body h1, .doc-body h2 { font: 600 var(--art-size-2) / 1.3 var(--art-font-display); margin: 40px 0 12px; }
.doc-body h3 { font: 600 var(--art-size-3) / 1.4 var(--art-font-text); margin: 28px 0 8px; }
.doc-body h4, .doc-body h5, .doc-body h6 { font: 600 var(--art-size-4) / 1.4 var(--art-font-text); margin: 20px 0 6px; }
.doc-body ul, .doc-body ol { margin: 12px 0 16px; padding-inline-start: 24px; }
.doc-body ul { padding-inline-start: 18px; }
.doc-body li { line-height: 1.65; }
.doc-body li + li { margin-top: 6px; }
.doc-body li > p { margin: 0 0 6px; }
.doc-body li::marker { color: var(--art-ink-muted); }
.doc-body li:has(> input[type="checkbox"]) { list-style: none; margin-inline-start: -18px; }
.doc-body input[type="checkbox"] { margin-block: 0; margin-inline: 0 8px; accent-color: var(--art-accent); }
.doc-body a { color: var(--art-accent); text-decoration: underline; text-underline-offset: 2px; }
.doc-body strong { font-weight: 600; }
.doc-body blockquote { margin: 12px 0 16px; padding-block: 8px; padding-inline: 16px 12px; background: color-mix(in srgb, var(--art-ink) 4.5%, transparent); border-inline-start: 4px solid color-mix(in srgb, var(--art-ink) 16%, transparent); border-start-end-radius: var(--art-radius-md); border-end-end-radius: var(--art-radius-md); color: var(--art-ink); }
.doc-body blockquote > :last-child { margin-bottom: 0; }
.doc-body hr { border: 0; border-top: 1px solid var(--art-rule); margin: 32px 0; }
.doc-body pre { margin: 8px 0 16px; white-space: pre-wrap; line-height: 1.55; }
.doc-body pre code { background: none; padding: 0; border-radius: 0; font-size: inherit; }
.doc-table { margin: 16px 0; overflow-x: auto; border: 1px solid var(--art-rule); border-radius: var(--art-radius-md); }
.doc-table table { min-width: 100%; border-collapse: collapse; font-size: var(--art-size-4); }
.doc-table thead { background: color-mix(in srgb, var(--art-ink) 4.5%, transparent); }
.doc-table th, .doc-table td { padding: 12px 16px; text-align: start; vertical-align: top; }
.doc-table th { font-weight: 600; }
.doc-table tr + tr td, .doc-table tbody tr:first-child td { border-top: 1px solid var(--art-rule); }
.doc-table th[align="right"], .doc-table td[align="right"] { text-align: right; font-variant-numeric: tabular-nums; }
.doc-table th[align="center"], .doc-table td[align="center"] { text-align: center; }
.doc-body img { max-width: 100%; height: auto; }
.doc-body details { margin: 8px 0; padding: 6px 10px; border: 1px solid var(--art-rule); border-radius: var(--art-radius-md); }
.doc-body summary { cursor: pointer; color: var(--art-ink-muted); }
.doc-contents { display: none; position: sticky; top: 24px; max-height: calc(100vh - 48px); overflow-y: auto; font-size: var(--art-size-5); padding-top: 8px; }
.doc-contents-label { margin: 0 0 8px; font-size: var(--art-size-5); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--art-ink-muted); }
.doc-contents-list { list-style: none; margin: 0; padding: 0; }
.doc-contents-list li { margin: 0; }
.doc-contents-list li[data-depth="1"] { padding-inline-start: 12px; }
.doc-contents-list a { display: block; padding-block: 4px; padding-inline: 10px 0; border-inline-start: 2px solid transparent; color: var(--art-ink-muted); text-decoration: none; line-height: 1.4; }
.doc-contents-list a:hover { color: var(--art-ink); border-inline-start-color: var(--art-accent); }
.doc-contents-menu { margin: -16px 0 28px; font-size: var(--art-size-4); }
.doc-contents-menu > summary { display: inline-flex; align-items: center; gap: 6px; min-height: 32px; padding: 4px 12px; border: 1px solid var(--art-rule); border-radius: var(--art-radius-md); color: var(--art-ink); cursor: pointer; list-style: none; }
.doc-contents-menu > summary::-webkit-details-marker { display: none; }
.doc-contents-menu > summary::after { content: ''; width: 6px; height: 6px; border-right: 1.5px solid currentColor; border-bottom: 1.5px solid currentColor; transform: translateY(-2px) rotate(45deg); }
.doc-contents-menu[open] > summary::after { transform: translateY(1px) rotate(-135deg); }
.doc-contents-menu > .doc-contents-list { margin-top: 8px; padding: 8px 12px; border: 1px solid var(--art-rule); border-radius: 8px; }
@media (min-width: 1000px) {
  .doc-layout.has-contents { display: grid; grid-template-columns: minmax(0, var(--art-measure)) 220px; justify-content: center; column-gap: 48px; align-items: start; }
  .doc-layout.has-contents .doc-paper { margin-inline: 0; }
  .doc-contents { display: block; }
  .doc-contents-menu { display: none; }
}
@media print {
  :root:root:root { color-scheme: light;${Object.entries(ARTIFACT_COLOR_TOKENS.light).map(([name, value]) => ` --art-${name}: ${value};`).join('')} }
  @page { margin: 18mm 16mm; }
  .doc-layout { display: block !important; padding: 0; }
  .doc-paper { max-width: none; }
  .doc-contents, .doc-contents-menu { display: none !important; }
  .doc-body h1, .doc-body h2, .doc-body h3 { break-after: avoid; }
  .doc-table, .doc-body pre, .doc-body blockquote, .doc-body img { break-inside: avoid; }
  .doc-body a { color: inherit; }
}
`;

export interface ArtifactDocumentOptions {
  /** The artifact's name: the page's title when the Markdown does not start with a `# ` heading. */
  title: string;
  /** The byline under the title, as the viewer writes it ("19 November 2026 · By you · Version 3"). */
  byline?: { date?: string; dateTime?: string; author?: string; version?: number };
}

const HTML_ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

/** The text of rendered inline HTML: tags dropped, the entities `escapeHtml` writes read back. */
function textOfHtml(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => HTML_ENTITIES[entity]!).replace(/\s+/g, ' ').trim();
}

/** A heading's anchor, as GitHub writes it ("Next steps" → "next-steps"), so a doc's own `#links` reach it. */
function headingSlug(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-') || 'section';
}

/** The leading `# Title` of a doc, and the Markdown after it (as the viewer splits them). */
function splitDocTitle(marked: Marked, markdown: string): { titleHtml?: string; body: string } {
  const tokens = marked.lexer(markdown);
  let offset = 0;
  for (const token of tokens) {
    if (token.type === 'space') {
      offset += token.raw.length;
      continue;
    }
    if (token.type !== 'heading' || token.depth !== 1) break;
    const end = offset + token.raw.length;
    // Only when the tokens give the source back as written; otherwise the doc keeps its heading.
    if (markdown.slice(offset, end) !== token.raw) break;
    return { titleHtml: marked.parseInline(token.text, { async: false }) as string, body: markdown.slice(end).replace(/^\s*\n/, '') };
  }
  return { body: markdown };
}

/** The headings the contents list shows: levels 2 and 3, or the body's top level when it has no level 2. */
function contentsEntries(headings: readonly ExportHeading[]): ExportHeading[] {
  const top = headings.some((h) => h.depth === 2) ? 2 : Math.min(...headings.map((h) => h.depth), 6);
  return headings.filter((h) => h.depth >= top && h.depth <= top + 1 && h.text);
}

function contentsList(entries: readonly ExportHeading[]): string {
  const top = Math.min(...entries.map((entry) => entry.depth));
  const items = entries.map((entry) => `<li data-depth="${entry.depth - top}"><a href="#${escapeHtml(entry.id)}">${escapeHtml(entry.text)}</a></li>`);
  return `<ol class="doc-contents-list">${items.join('')}</ol>`;
}

/**
 * A doc artifact as one offline HTML file that looks like the viewer (ART-17): its title (the
 * leading `# ` heading, else the artifact's name) and byline, the body in the reading column with
 * the kit's faces, a contents list from its headings, light and dark. Raw HTML in the Markdown is
 * shown as text, remote images are not loaded, and the page runs no script.
 */
export function markdownToArtifactDocument(markdown: string, options: ArtifactDocumentOptions): string {
  const headings: ExportHeading[] = [];
  const taken = new Map<string, number>();
  const marked = exportMarked((depth, html) => {
    const text = textOfHtml(html);
    const base = headingSlug(text);
    const seen = taken.get(base) ?? 0;
    taken.set(base, seen + 1);
    const id = seen === 0 ? base : `${base}-${seen}`;
    headings.push({ depth, text, id });
    return id;
  });
  const { titleHtml, body } = splitDocTitle(marked, markdown);
  // Tables scroll inside a frame of their own, as in the viewer
  const bodyHtml = (marked.parse(body, { async: false }) as string)
    .replace(/<table>/g, '<div class="doc-table"><table>')
    .replace(/<\/table>/g, '</table></div>');
  const entries = contentsEntries(headings);
  const showContents = entries.length >= 2;
  const heading = titleHtml ?? escapeHtml(options.title);
  const pageTitle = titleHtml ? textOfHtml(titleHtml) || options.title : options.title;

  const { date, dateTime, author, version } = options.byline ?? {};
  const parts = [
    date ? (dateTime ? `<time datetime="${escapeHtml(dateTime)}">${escapeHtml(date)}</time>` : escapeHtml(date)) : '',
    author ? `<span>${escapeHtml(author)}</span>` : '',
    version && version > 1 ? `<span>Version ${version}</span>` : '',
  ].filter(Boolean);
  const byline = parts.length > 0 ? `\n<p class="doc-byline">${parts.join('<span aria-hidden="true"> · </span>')}</p>` : '';

  return `<!doctype html>
${htmlOpenTag(markdown)}
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${EXPORT_CSP_NO_SCRIPTS}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="generator" content="Nexgile Code">
<title>${escapeHtml(pageTitle)}</title>
${ARTIFACT_DOCUMENT_FONT_LINKS}
<style>${artifactThemeCss()}
${ARTIFACT_DOCUMENT_STYLE}</style>
</head>
<body class="art-document">
<div class="doc-layout${showContents ? ' has-contents' : ''}">
<article class="doc-paper" aria-labelledby="doc-title">
<header class="doc-header">
<h1 id="doc-title">${heading}</h1>${byline}
</header>${showContents ? `\n<details class="doc-contents-menu"><summary>Contents</summary>${contentsList(entries)}</details>` : ''}
<div class="doc-body">
${bodyHtml}</div>
</article>${showContents ? `\n<nav class="doc-contents" aria-labelledby="doc-contents-label"><p id="doc-contents-label" class="doc-contents-label">Contents</p>${contentsList(entries)}</nav>` : ''}
</div>
</body>
</html>
`;
}
