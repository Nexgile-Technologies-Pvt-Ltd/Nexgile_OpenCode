/**
 * `#url <link>`: fetch a web page and add it to the prompt as Markdown-ish text.
 *
 * The user typed the link on their own machine, so local and private addresses
 * (a dev server on localhost, an intranet wiki) are allowed, unlike the agent's
 * own web fetch tool.
 */

import { parse, HTMLElement, TextNode, type Node } from 'node-html-parser'
import { normalizeProjectContextUrl } from '@nexgile/shared/projects'
import type { ResolvedChatContext } from '@nexgile/shared/protocol'
import { capText } from './files'

const FETCH_TIMEOUT_MS = 20_000
const MAX_DOWNLOAD_BYTES = 5 * 1024 * 1024
const MAX_TEXT_CHARS = 60_000

export interface UrlContextOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
  maxTextChars?: number
}

export async function resolveUrlContext(argument: string | undefined, options: UrlContextOptions = {}): Promise<ResolvedChatContext> {
  if (!argument?.trim()) throw new Error('Add a link after #url, for example #url https://example.com/docs')
  const url = normalizeProjectContextUrl(argument)
  const { contentType, text, finalUrl } = await fetchText(url, options)
  const maxChars = options.maxTextChars ?? MAX_TEXT_CHARS

  let title: string | undefined
  let body: string
  if (contentType.includes('html') || /^\s*<(!doctype html|html)/i.test(text)) {
    const page = htmlToMarkdown(text)
    title = page.title
    body = page.markdown
  } else if (contentType.includes('json')) {
    try {
      body = JSON.stringify(JSON.parse(text), null, 2)
    } catch {
      body = text
    }
  } else {
    body = text
  }
  if (!body.trim()) throw new Error(`No readable text at ${finalUrl}`)

  const parsed = new URL(finalUrl)
  const shortUrl = `${parsed.host}${parsed.pathname === '/' ? '' : parsed.pathname}`
  return {
    label: title ? truncateLabel(title) : truncateLabel(shortUrl),
    // The page's own h1 usually repeats the title; only add one when it doesn't.
    body: `${title && !body.trimStart().startsWith(`# ${title}`) ? `# ${title}\n` : ''}Source: ${finalUrl}\n\n${capText(body.trim(), maxChars, 'page')}`,
    attrs: { url: finalUrl, ...(title ? { title } : {}) },
  }
}

async function fetchText(url: string, options: UrlContextOptions): Promise<{ contentType: string; text: string; finalUrl: string }> {
  const doFetch = options.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FETCH_TIMEOUT_MS)
  let response: Response
  try {
    response = await doFetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; NexgileCode context fetch)',
        Accept: 'text/html,application/xhtml+xml,text/plain,text/markdown,application/json;q=0.9,*/*;q=0.5',
      },
    })
  } catch (error) {
    clearTimeout(timer)
    if (controller.signal.aborted) throw new Error(`Timed out fetching ${url}`)
    throw new Error(`Could not fetch ${url}: ${error instanceof Error ? error.message : String(error)}`)
  }
  try {
    if (!response.ok) throw new Error(`${url} answered ${response.status}${response.statusText ? ` ${response.statusText}` : ''}`)
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
    if (contentType && !/text\/|json|xml|javascript|markdown/.test(contentType)) {
      throw new Error(`${url} is not a web page (${contentType.split(';')[0]}). Download it and attach the file instead`)
    }
    const bytes = await readCapped(response, MAX_DOWNLOAD_BYTES)
    return { contentType, text: new TextDecoder('utf-8').decode(bytes), finalUrl: response.url || url }
  } finally {
    clearTimeout(timer)
  }
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader()
  if (!reader) {
    const buffer = new Uint8Array(await response.arrayBuffer())
    return buffer.subarray(0, maxBytes)
  }
  const chunks: Uint8Array[] = []
  let total = 0
  while (total < maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    total += value.byteLength
  }
  await reader.cancel().catch(() => {})
  const out = new Uint8Array(Math.min(total, maxBytes))
  let offset = 0
  for (const chunk of chunks) {
    const slice = chunk.subarray(0, out.length - offset)
    out.set(slice, offset)
    offset += slice.length
    if (offset >= out.length) break
  }
  return out
}

function truncateLabel(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 60 ? `${flat.slice(0, 57)}…` : flat
}

// ---------------------------------------------------------------------------
// HTML → Markdown (headings, paragraphs, lists, links, code, tables as rows)
// ---------------------------------------------------------------------------

const NOISE = 'script, style, noscript, iframe, svg, nav, footer, header, aside, form, button, template'

/** Convert an HTML page to readable Markdown. Exported for tests. */
export function htmlToMarkdown(html: string): { title?: string; markdown: string } {
  const root = parse(html, { blockTextElements: { script: false, style: false, pre: true, noscript: false } })
  const title = root.querySelector('title')?.text.trim() || root.querySelector('h1')?.text.trim() || undefined
  root.querySelectorAll(NOISE).forEach(el => el.remove())
  const main = root.querySelector('main, article, [role="main"]') ?? root.querySelector('body') ?? root
  const markdown = render(main).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return { title: title ? decode(title) : undefined, markdown }
}

function render(node: Node): string {
  if (node instanceof TextNode) return decode(node.rawText).replace(/\s+/g, ' ')
  if (!(node instanceof HTMLElement)) return ''
  const tag = node.tagName?.toLowerCase() ?? ''
  const inner = () => node.childNodes.map(render).join('')
  switch (tag) {
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      return `\n\n${'#'.repeat(Number(tag[1]))} ${inner().trim()}\n\n`
    case 'p': case 'div': case 'section': case 'blockquote': case 'figure': case 'dl':
      return `\n\n${inner().trim()}\n\n`
    case 'br':
      return '\n'
    case 'hr':
      return '\n\n---\n\n'
    case 'li':
      return `\n- ${inner().trim()}`
    case 'ul': case 'ol':
      return `\n${inner()}\n`
    case 'pre':
      return `\n\n\`\`\`\n${decode(node.text).replace(/\n+$/, '')}\n\`\`\`\n\n`
    case 'code':
      return `\`${inner().trim()}\``
    case 'a': {
      const text = inner().trim()
      const href = node.getAttribute('href')
      return href && text && !href.startsWith('#') && !href.startsWith('javascript:') ? `[${text}](${href})` : text
    }
    case 'strong': case 'b':
      return `**${inner().trim()}**`
    case 'em': case 'i':
      return `*${inner().trim()}*`
    case 'img': {
      const alt = node.getAttribute('alt')
      return alt ? `[image: ${alt}]` : ''
    }
    case 'tr':
      return `\n| ${node.childNodes.filter(c => c instanceof HTMLElement).map(c => render(c).trim()).join(' | ')} |`
    case 'table':
      return `\n\n${inner()}\n\n`
    default:
      return inner()
  }
}

function decode(text: string): string {
  return text
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&amp;/g, '&')
}
