import LinkifyIt from 'linkify-it'
import { endAtWideMark, WIDE_MARKS } from '@nexgile/shared/utils/written-address'
import { FILE_EXTENSIONS_PATTERN, isFileNameInText } from '../../lib/file-classification'
import { FILE_POSITION_PATTERN, splitFilePosition } from '../../lib/file-position'

/**
 * Linkify - URL and file path detection for markdown preprocessing
 *
 * Uses linkify-it (12M downloads/week) for battle-tested URL detection,
 * plus custom regex for local file paths.
 */

// Initialize linkify-it with default settings (fuzzy URLs, emails enabled)
const linkify = new LinkifyIt()

// File path regex - detects absolute/home/explicit-relative/bare-relative paths with common extensions
// Examples: /Users/foo.ts, ~/src/app.tsx, ./README.md, ../guide.md, apps/electron/src/main.ts,
// and Windows drive paths C:/proj/server.js, C:\proj\server.js (Windows QA run, F12), short names
// such as C:\Users\ADMINI~1\AppData\Local\Temp\run.log included
// A Chinese sentence has its own marks around one: 见（src/main.ts），
// A line after the path belongs to it (src/main.rs:49), so the link opens the file there
// Extensions derived from file-classification.ts to stay in sync with preview support
//
// Names have the letters of any language: docs/übersicht.md, отчёт.xlsx, site/商品案内.html. Chinese, Japanese and Thai put no
// space between words, so there nothing tells where a bare name begins (次に商品案内.html). Their letters count behind a slash and
// in marks (「商品案内.html」); otherwise they are the sentence around a name: 次にsite/index.htmlを開く
const NO_SPACES = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}\\p{Script=Myanmar}'
/** The name until a slash. One class behind one look ahead: a letter that two branches take makes the search endless. */
const NAME = `(?![${NO_SPACES}])[\\p{L}0-9_](?:(?![${NO_SPACES}])[\\w\\-.@%\\p{L}\\p{M}])*`
/** What follows a slash. の, を and へ stand between words: src/components/のButton.tsx */
const AFTER_SLASH = '/(?![のをへ])[\\w\\-.@%\\p{L}\\p{M}]*'
// A name that begins in the middle of such a sentence has at most 30 folders: a long text without a space (商a/商a/…) begins one at each of them
const FILE_PATH_REGEX_SOURCE = `(?:${[
  `(?<=^|[\\s([\\{<${WIDE_MARKS}])(?:[A-Za-z]:[\\\\/][\\w\\-./\\\\@%~\\p{L}\\p{M}]*|(?:~|\\.\\.?)?(?:${AFTER_SLASH})+|${NAME}(?:${AFTER_SLASH})*)`,
  `(?<=[${NO_SPACES}])(?:(?:~|\\.\\.?)(?:${AFTER_SLASH}){1,30}|[A-Za-z0-9_][\\w\\-.@%]*(?:${AFTER_SLASH}){0,30})`,
  `(?<=[(（「『【《〈“])\\p{L}[\\w\\-.@%\\p{L}\\p{M}]*(?:${AFTER_SLASH})*`,
].join('|')})\\.(?:${FILE_EXTENSIONS_PATTERN})(?:${FILE_POSITION_PATTERN})?(?=[\\s)\\]}\\.,:;!?>،؛؟।${WIDE_MARKS}${NO_SPACES}\\p{Script=Hangul}]|$)`
const FILE_PATH_REGEX = new RegExp(FILE_PATH_REGEX_SOURCE, 'giu')
/** Where the sentence goes on right behind a name: site/商品.htmlを開いて次にindex.html. Not in the pattern above: as a look ahead at each letter it made a long text take seconds. */
const SENTENCE_GOES_ON = new RegExp(`\\.(?:${FILE_EXTENSIONS_PATTERN})(?=[${NO_SPACES}])`, 'iu')
const FILE_PATH_PRETEST_REGEX = new RegExp(FILE_PATH_REGEX_SOURCE, 'iu')

// File-path regex for markdown anchor targets (entire href/text value)
// Used by Markdown.tsx click handler to route file links to onFileClick.
const FILE_PATH_TARGET_REGEX = new RegExp(
  `^(?!https?://|mailto:|ftp://|data:)(?:/|~/|\./|\.\./|[\\p{L}0-9_][\\w\\-./@%\\p{L}\\p{M}]*)[\\w\\-./@%\\p{L}\\p{M}]*\\.(?:${FILE_EXTENSIONS_PATTERN})$`,
  'iu'
)

// Windows absolute paths as anchor targets: `C:\Users\me\spec.md`, `C:/Users/me/spec.md`,
// `\\server\share\notes.md` (any characters Windows allows in a name, spaces included).
// A drive or UNC root identifies a local target even when it is a folder without an extension.
const WINDOWS_FILE_PATH_TARGET_REGEX = /^(?:[A-Za-z]:[\\/]|\\\\[^\\/]+[\\/])[^<>:"|?*\r\n]*$/

interface DetectedLink {
  type: 'url' | 'email' | 'file'
  text: string
  url: string
  start: number
  end: number
  /** A URL found without a scheme (`example.com`) */
  fuzzy?: boolean
}

interface CodeRange {
  start: number
  end: number
}

/**
 * Find all code block and inline code ranges in text
 * These ranges should be excluded from link detection
 */
function findCodeRanges(text: string): CodeRange[] {
  const ranges: CodeRange[] = []

  // Find fenced code blocks (```...```)
  const fencedRegex = /```[\s\S]*?```/g
  let match
  while ((match = fencedRegex.exec(text)) !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }

  // Find inline code (`...`)
  // But skip escaped backticks and code inside fenced blocks
  const inlineRegex = /(?<!`)`(?!`)([^`\n]+)`(?!`)/g
  while ((match = inlineRegex.exec(text)) !== null) {
    const pos = match.index
    // Check if this is inside a fenced block
    const insideFenced = ranges.some(r => pos >= r.start && pos < r.end)
    if (!insideFenced) {
      ranges.push({ start: pos, end: pos + match[0].length })
    }
  }

  return ranges
}

/**
 * Check if a position is inside any code range
 */
function isInsideCode(pos: number, ranges: CodeRange[]): boolean {
  return ranges.some(r => pos >= r.start && pos < r.end)
}

/**
 * Find all markdown link ranges in text: both [text](...) and [text][ref] patterns.
 * Returns ranges covering the entire link syntax so any URL detected within
 * these spans is skipped by preprocessLinks() — preventing nested/broken links.
 */
function findMarkdownLinkRanges(text: string): CodeRange[] {
  const ranges: CodeRange[] = []

  // Match [text](url) — inline links; an address in <…> may have parentheses of its own
  const inlineLinkRegex = /\[(?:[^\[\]]|\\\[|\\\])*\]\((?:<[^<>\n]*>)?[^)]*\)/g
  let match
  while ((match = inlineLinkRegex.exec(text)) !== null) {
    ranges.push({ start: match.index, end: match.index + match[0].length })
  }

  // Match [text][ref] — reference links
  const refLinkRegex = /\[(?:[^\[\]]|\\\[|\\\])*\]\[[^\]]*\]/g
  while ((match = refLinkRegex.exec(text)) !== null) {
    // Avoid duplicates with inline links that already matched
    const r = { start: match.index, end: match.index + match[0].length }
    const alreadyCovered = ranges.some(existing => rangesOverlap(existing, r))
    if (!alreadyCovered) {
      ranges.push(r)
    }
  }

  return ranges
}

/**
 * Find the HTML tags (`<img src="https://…">`) and the autolinks (`<https://…>`) in text. A link put into a tag
 * would show the page or template somebody pasted with brackets it does not have; an autolink is a link already.
 */
function findTagRanges(text: string): CodeRange[] {
  return Array.from(text.matchAll(/<(?:[a-z][\w-]*(?:\s[^<>]*)?|https?:\/\/[^<>\s]*)>/gi), tag => ({ start: tag.index, end: tag.index + tag[0].length }))
}

/**
 * Check if a position falls inside any markdown link range
 */
function isInsideMarkdownLink(pos: number, ranges: CodeRange[]): boolean {
  return ranges.some(r => pos >= r.start && pos < r.end)
}

/**
 * Check if ranges overlap
 */
function rangesOverlap(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end
}

/**
 * Detect all links (URLs, emails, file paths) in text
 */
export function detectLinks(text: string): DetectedLink[] {
  const links: DetectedLink[] = []

  // 1. Detect URLs and emails with linkify-it
  const urlMatches = linkify.match(text) || []
  // linkify-it doesn't strip trailing asterisks from bold/italic markdown,
  // which causes broken links when URLs are wrapped like **url** or *url*
  // Note: _ and ~ are valid URL chars so we only strip *
  const trailingMarkdownRe = /\*+$/
  for (const match of urlMatches) {
    // A bare file name such as `spec.md` or `notes.sh` is not a web address, even
    // though .md and .sh are country domains: leave it to the file-path pass below.
    const isFuzzy = match.schema === ''
    const name = splitFilePosition(match.text).path
    if (isFuzzy && !/^www\./i.test(match.text) && !match.text.includes('/') && FILE_PATH_TARGET_REGEX.test(name) && isFileNameInText(name)) continue

    // Nor is a property (`os.name`, `req.user.name`) one, though .name is a domain too
    if (isFuzzy && /^(?!www\.)[\w.]+\.name$/i.test(match.text)) continue

    // Nor a name whose ending has a capital: ASP.NET, VB.NET, or code such as Order.Id and Basket.Web. An address in a
    // sentence ends in small letters
    if (isFuzzy && /^(?!www\.)[^/:?#]*\.[a-z]*[A-Z][A-Za-z]*$/.test(match.text)) continue

    let matchText = match.text
    let matchUrl = match.url
    let matchEnd = match.lastIndex

    const stripped = endAtWideMark(matchText).replace(trailingMarkdownRe, '')
    if (stripped !== matchText) {
      const diff = matchText.length - stripped.length
      matchText = stripped
      matchUrl = matchUrl.slice(0, -diff)
      matchEnd -= diff
    }

    links.push({
      type: match.schema === 'mailto:' ? 'email' : 'url',
      text: matchText,
      url: matchUrl,
      start: match.index,
      end: matchEnd,
      fuzzy: isFuzzy,
    })
  }

  // 2. Detect file paths with custom regex
  // Reset regex state
  FILE_PATH_REGEX.lastIndex = 0
  let fileMatch
  while ((fileMatch = FILE_PATH_REGEX.exec(text)) !== null) {
    let path = fileMatch[0]
    const goesOn = SENTENCE_GOES_ON.exec(path)
    if (goesOn) {
      path = path.slice(0, goesOn.index + goesOn[0].length)
      FILE_PATH_REGEX.lastIndex = fileMatch.index + path.length
    }
    if (!isFileNameInText(splitFilePosition(path).path)) continue // `user.profile`
    const start = fileMatch.index

    // Check for overlaps with URL matches (URLs take precedence), except a
    // schemeless URL inside a Windows path (`C:\proj\README.md` holds `README.md`)
    const pathRange = { start, end: start + path.length }
    const isDrivePath = /^[A-Za-z]:[\\/]/.test(path)
    const overlapping = links.filter(link => rangesOverlap(pathRange, link))
    if (overlapping.some(link => !(isDrivePath && link.fuzzy && link.start >= pathRange.start && link.end <= pathRange.end))) continue
    for (const link of overlapping) links.splice(links.indexOf(link), 1)

    links.push({
      type: 'file',
      text: path,
      url: path, // File paths are passed as-is to onFileClick handler
      start,
      end: start + path.length
    })
  }

  // Sort by position
  return links.sort((a, b) => a.start - b.start)
}

/**
 * Detect placeholder/fabricated URLs that the AI generated without knowing the real URL.
 * These are URLs like `https://github.com/...` or `https://example.com/...`
 * that should be stripped back to inline code instead of rendered as links.
 */
const PLACEHOLDER_URL_PATTERN = /\/\.\.\.(?:[)/\s#?]|$)/

/**
 * Check if a URL looks like a placeholder/fabricated URL.
 * Returns true for URLs containing path segments like `/...`
 */
export function isPlaceholderUrl(url: string): boolean {
  return PLACEHOLDER_URL_PATTERN.test(url)
}

/**
 * Strip markdown links with placeholder URLs back to plain text.
 * Converts `[text](https://github.com/...)` → `text`
 * Respects code blocks — links inside fenced or inline code are not touched.
 */
function stripPlaceholderLinks(text: string): string {
  const codeRanges = findCodeRanges(text)
  // Match markdown links [text](url) where url contains placeholder patterns
  return text.replace(
    /\[([^\[\]]*)\]\(([^)]*)\)/g,
    (fullMatch, linkText: string, url: string, offset: number) => {
      // Don't modify links inside code blocks
      if (isInsideCode(offset, codeRanges)) return fullMatch

      if (isPlaceholderUrl(url)) {
        // Strip the link, keep just the display text as plain text
        if (!linkText.trim()) return fullMatch
        return linkText
      }
      return fullMatch
    }
  )
}

/**
 * Preprocess text to convert raw URLs and file paths into markdown links
 * Skips code blocks and already-linked content
 */
export function preprocessLinks(text: string): string {
  // First pass: strip markdown links with placeholder/fabricated URLs
  // (e.g., AI-generated `[commit](https://github.com/...)` → `\`commit\``)
  text = stripPlaceholderLinks(text)

  // Quick check - if no potential links, return early
  if (!linkify.pretest(text) && !FILE_PATH_PRETEST_REGEX.test(text)) {
    return text
  }

  const codeRanges = findCodeRanges(text)
  const markdownLinkRanges = [...findMarkdownLinkRanges(text), ...findTagRanges(text)]
  const links = detectLinks(text)

  if (links.length === 0) return text

  // Build result, converting raw links to markdown links
  let result = ''
  let lastIndex = 0

  for (const link of links) {
    // Skip if inside code block
    if (isInsideCode(link.start, codeRanges)) continue

    // Skip if inside an existing markdown link (text or href portion) or an HTML tag
    if (isInsideMarkdownLink(link.start, markdownLinkRanges)) continue

    // Add text before this link
    result += text.slice(lastIndex, link.start)

    // Convert to markdown link
    result += `[${link.text}](${link.url})`

    lastIndex = link.end
  }

  // Add remaining text
  result += text.slice(lastIndex)

  return result
}

/**
 * Test if text contains any detectable links
 * Useful for optimization - skip preprocessing if no links present
 */
export function hasLinks(text: string): boolean {
  return linkify.pretest(text) || FILE_PATH_PRETEST_REGEX.test(text)
}

/**
 * Check whether a markdown anchor target should be treated as a local file path.
 * Used by click handlers to route local paths to onFileClick instead of onUrlClick.
 */
export function isFilePathTarget(target: string): boolean {
  // `src/main.rs:49` is the file src/main.rs
  const trimmed = splitFilePosition(target.trim()).path
  // An explicitly linked directory or extensionless file can have an unambiguous path prefix.
  // Leave protocol-relative web links to URL handling.
  if (trimmed.startsWith('//')) return false
  if (/^(?:\/|~\/|\.{1,2}[\\/])/.test(trimmed)) return true
  return FILE_PATH_TARGET_REGEX.test(trimmed) || WINDOWS_FILE_PATH_TARGET_REGEX.test(trimmed)
}
