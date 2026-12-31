/**
 * Every place the app's own pages put HTML text into the DOM (WEB-10 step 8).
 *
 * Scans `packages/app-ui/src`, `packages/ui/src`, `apps/web/src` and the frames page
 * (`apps/web/frames`), tests and the playground excluded, for `dangerouslySetInnerHTML`,
 * `innerHTML =`, `outerHTML =`, `insertAdjacentHTML`, `document.write`, `srcdoc` and the other
 * HTML parsing calls, and fails when a file has a sink the list below does not name, or more sinks
 * than it says. Each entry says where its HTML comes from and why that is safe. A new sink needs an
 * entry here, reviewed like any other security change.
 */
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const ROOT = resolve(import.meta.dir, '../../../..')
const SCANNED = ['packages/app-ui/src', 'packages/ui/src', 'apps/web/src', 'apps/web/frames']

/** What counts as a sink, by name (code only: comments are removed before the scan). */
export const SINK_PATTERNS: Array<[name: string, pattern: RegExp]> = [
  ['dangerouslySetInnerHTML', /\bdangerouslySetInnerHTML\b/g],
  ['innerHTML =', /\.innerHTML\s*\+?=(?!=)/g],
  ['outerHTML =', /\.outerHTML\s*\+?=(?!=)/g],
  ['insertAdjacentHTML', /\binsertAdjacentHTML\b/g],
  ['document.write', /\b(?:\w*[dD]ocument|doc)\.write(?:ln)?\s*\(/g],
  ['srcdoc', /\bsrc[dD]oc\s*=(?!=)/g],
  ['createContextualFragment', /\bcreateContextualFragment\b/g],
  ['setHTMLUnsafe', /\b(?:setHTMLUnsafe|parseHTMLUnsafe)\b/g],
]

interface AllowedSink {
  /** Sinks of each kind in the file. */
  sinks: Partial<Record<string, number>>
  /** Where the HTML comes from. */
  source: string
  /** Why it cannot run a script in the page. */
  safe: string
}

export const ALLOWED_SINKS: Record<string, AllowedSink> = {
  'packages/app-ui/src/renderer/components/ui/entity-icon.tsx': {
    sinks: { dangerouslySetInnerHTML: 2 },
    source: 'source and skill icon SVG files (in the cloud, from the connected repository)',
    safe: 'cleaned by DOMPurify with its SVG profiles before it is cached (icon-sanitize.ts, sanitizeInlineSvg); without a DOM nothing is drawn inline',
  },
  'packages/app-ui/src/renderer/components/ui/rich-text-input.tsx': {
    sinks: { 'innerHTML =': 3 },
    source: 'the chat input\'s own text, with a badge per mention (names, paths, icon URLs from configs)',
    safe: 'textToHTML escapes the text, renderBadgeHTML escapes every label, title, data attribute and icon URL (rich-text-input.test.ts); the icons are the app\'s own constants or an emoji the strict emoji pattern accepts',
  },
  'packages/ui/src/components/markdown/MarkdownLatexBlock.tsx': {
    sinks: { dangerouslySetInnerHTML: 1 },
    source: 'KaTeX output for a ```latex block',
    safe: 'katex.renderToString with trust left false: the formula is escaped, \\href, \\url and \\html* are refused',
  },
  'packages/ui/src/components/markdown/MarkdownMermaidBlock.tsx': {
    sinks: { dangerouslySetInnerHTML: 1 },
    source: 'beautiful-mermaid SVG for a ```mermaid block (labels from the answer or document)',
    safe: 'renderInlineMermaidSvg cleans it with DOMPurify (mermaid-inline-svg.test.ts)',
  },
  'packages/ui/src/components/overlay/MermaidPreviewOverlay.tsx': {
    sinks: { dangerouslySetInnerHTML: 1 },
    source: 'the same diagram SVG, passed in by MarkdownMermaidBlock',
    safe: 'cleaned again with sanitizeInlineSvg, so any caller is covered',
  },
  'packages/ui/src/components/markdown/TiptapSlashMenu.ts': {
    sinks: { 'innerHTML =': 1 },
    source: 'the constant empty string',
    safe: 'clears the menu\'s container; no text goes in',
  },
  'packages/ui/src/components/markdown/CodeBlock.tsx': {
    sinks: { dangerouslySetInnerHTML: 2 },
    source: 'Shiki output for a code block',
    safe: 'Shiki escapes the code text; the theme and language names are the app\'s own',
  },
  'packages/ui/src/components/code-viewer/ShikiCodeViewer.tsx': {
    sinks: { dangerouslySetInnerHTML: 1 },
    source: 'Shiki output for a file',
    safe: 'Shiki escapes the code text',
  },
  'packages/ui/src/components/artifacts/gallery/ArtifactGalleryCard.tsx': {
    sinks: { dangerouslySetInnerHTML: 1 },
    source: 'Shiki output for a code artifact\'s thumbnail',
    safe: 'Shiki escapes the code text',
  },
  'packages/ui/src/components/artifacts/renderers/CodeArtifactRenderer.tsx': {
    sinks: { dangerouslySetInnerHTML: 1 },
    source: 'the code artifact drawn from Shiki tokens',
    safe: 'every piece of text and every colour goes through escapeHtml in the same file',
  },
  'packages/ui/src/components/ui/BrowserControls.tsx': {
    sinks: { dangerouslySetInnerHTML: 1 },
    source: 'a constant <style> rule for the themed toolbar',
    safe: 'no value is interpolated; the page\'s theme colour goes through safeCssColor into style properties only',
  },
  'packages/ui/src/components/frames/IsolatedFrame.tsx': {
    sinks: { srcdoc: 1 },
    source: 'an artifact\'s or a preview\'s HTML, on the desktop',
    safe: 'an iframe with a sandbox and no allow-same-origin, so the HTML runs in an opaque origin; on the web the frames origin (WEB-13) is used instead of srcdoc',
  },
  'apps/web/frames/frame-host.ts': {
    sinks: { 'document.write': 1 },
    source: 'an artifact\'s or a preview\'s HTML, sent by the app to the frames origin',
    safe: 'written into the frame\'s own document on the frames origin (WEB-13), a different site from the app with its own policy; it never reaches the app page',
  },
  'apps/web/src/cloud/wiki/WikiDrawing.tsx': {
    sinks: { dangerouslySetInnerHTML: 1 },
    source: 'the drawing of a picture on a page of a wiki (names of boxes and arrows, written by the agent or a person)',
    safe: 'renderInlineMermaidSvg cleans it with DOMPurify (mermaid-inline-svg.test.ts), and flowchartOf quotes every name (wiki-shape.test.ts)',
  },
  'apps/web/src/studio/mail-designs/Preview.tsx': {
    sinks: { srcdoc: 1 },
    source: 'the made-up email that `drawMail` (packages/agent-spec/src/mail-designs) draws in the design of a product',
    safe: 'cleanMailHtml takes scripts, handlers and frames out of the design and every word is escaped; the iframe\'s sandbox has no allow-scripts, allow-forms, allow-popups or allow-top-navigation, so nothing in it runs or leads anywhere',
  },
}

const EXCLUDED = [/(^|\/)__tests__\//, /\.test\.tsx?$/, /\.e2e\.ts$/, /(^|\/)playground\//, /\.d\.ts$/]

function* sourceFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
    const path = join(dir, entry.name)
    if (entry.isDirectory()) yield* sourceFiles(path)
    else if (/\.(tsx?|jsx?|mjs|html)$/.test(entry.name)) yield path
  }
}

/** The code with block and line comments replaced by spaces (strings with `//` keep the rest of the line). */
export function withoutComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, (_, before: string) => before)
}

export function sinksIn(code: string): Record<string, number> {
  const clean = withoutComments(code)
  const found: Record<string, number> = {}
  for (const [name, pattern] of SINK_PATTERNS) {
    const count = clean.match(pattern)?.length ?? 0
    if (count) found[name] = count
  }
  return found
}

function scan(): Record<string, Record<string, number>> {
  const result: Record<string, Record<string, number>> = {}
  for (const folder of SCANNED) {
    for (const file of sourceFiles(join(ROOT, folder))) {
      const path = relative(ROOT, file).split(sep).join('/')
      if (EXCLUDED.some(pattern => pattern.test(path))) continue
      const found = sinksIn(readFileSync(file, 'utf8'))
      if (Object.keys(found).length) result[path] = found
    }
  }
  return result
}

describe('HTML sinks', () => {
  test('every sink in the scanned folders is on the list, with its count, source and reason', () => {
    const found = scan()
    const unexpected = Object.entries(found)
      .filter(([path, sinks]) => JSON.stringify(sinks) !== JSON.stringify(ALLOWED_SINKS[path]?.sinks))
      .map(([path, sinks]) => `${path}: ${JSON.stringify(sinks)} (listed: ${JSON.stringify(ALLOWED_SINKS[path]?.sinks ?? null)})`)
    expect(unexpected).toEqual([])
    // A listed file that no longer has its sinks: take it off the list
    expect(Object.keys(ALLOWED_SINKS).filter(path => !found[path])).toEqual([])
    for (const [path, entry] of Object.entries(ALLOWED_SINKS)) {
      expect(entry.source.length, path).toBeGreaterThan(10)
      expect(entry.safe.length, path).toBeGreaterThan(10)
    }
  })

  test('the scan finds each kind of sink, and ignores comments', () => {
    const code = [
      '<div dangerouslySetInnerHTML={{ __html: x }} />',
      'el.innerHTML = x; el.innerHTML += y; if (el.innerHTML === "") {}',
      'el.outerHTML = x',
      "el.insertAdjacentHTML('beforeend', x)",
      'document.write(x); frameDocument.writeln(x); doc.write(x); stream.write(x)',
      'frame.srcdoc = x; <iframe srcDoc={x} />',
      'range.createContextualFragment(x); el.setHTMLUnsafe(x)',
      '// el.innerHTML = commented',
      '/* document.write(commented) */',
      "const url = 'https://example.com'; el.innerHTML = after",
    ].join('\n')
    expect(sinksIn(code)).toEqual({
      dangerouslySetInnerHTML: 1,
      'innerHTML =': 3,
      'outerHTML =': 1,
      insertAdjacentHTML: 1,
      'document.write': 3,
      srcdoc: 2,
      createContextualFragment: 1,
      setHTMLUnsafe: 1,
    })
  })

  test('a new file with dangerouslySetInnerHTML is not on the list, so the first test would fail for it', () => {
    const path = 'packages/ui/src/components/NewWidget.tsx'
    const sinks = sinksIn('export const W = () => <div dangerouslySetInnerHTML={{ __html: html }} />')
    expect(sinks).toEqual({ dangerouslySetInnerHTML: 1 })
    expect(JSON.stringify(sinks)).not.toBe(JSON.stringify(ALLOWED_SINKS[path]?.sinks))
  })
})
