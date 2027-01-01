/**
 * What stops people who use a keyboard or a screen reader (SCN-5, the search for barriers), as far as the text of a page shows it: a picture without words, a thing to
 * click that no key reaches, a field without a name, a focus that nobody sees. Tags are read whole, also over several lines. What only the running page shows is
 * measured in the browser of the workspace when a finding is repaired (`../measure.ts`).
 */
import { type Mark, Marks } from './marks.ts'

interface Tag {
  name: string
  /** Its attributes, as they are written. */
  text: string
  /** From 1. */
  line: number
  /** Behind its `>`. */
  end: number
  /** `<img … />` */
  isClosed: boolean
}

const TAG_MAX_CHARS = 4_000
const TAGS_MAX = 20_000

/** The opening tags of a page: HTML, JSX, and the templates between them. A `>` in quotes or braces ends no tag. */
function tagsOf(text: string): Tag[] {
  const tags: Tag[] = []
  let line = 1
  let counted = 0
  const begins = /<([A-Za-z][\w.:-]*)(?=[\s/>])/g
  for (let m = begins.exec(text); m && tags.length < TAGS_MAX; m = begins.exec(text)) {
    let at = begins.lastIndex
    const most = Math.min(text.length, at + TAG_MAX_CHARS)
    let [quote, depth] = ['', 0]
    for (; at < most; at++) {
      const char = text[at]!
      if (quote) {
        if (char === quote && text[at - 1] !== '\\') quote = ''
      } else if (depth === 0 ? char === '"' || char === "'" : char === '"' || char === "'" || char === '`') quote = char
      else if (char === '{') depth++
      else if (char === '}') depth = Math.max(0, depth - 1)
      else if (depth === 0 && (char === '>' || char === '<')) break
    }
    // `a < b` and `Map<string, X>` are no tags
    if (text[at] !== '>' || (m.index > 0 && /[\w)]/.test(text[m.index - 1]!))) continue
    for (; counted < m.index; counted++) if (text.charCodeAt(counted) === 10) line++
    tags.push({ name: m[1]!, text: text.slice(begins.lastIndex, at), line, end: at + 1, isClosed: text[at - 1] === '/' })
    begins.lastIndex = at + 1
  }
  return tags
}

const has = (tag: Tag, name: string): boolean => new RegExp(`(?:^|[\\s:@(\\[])${name}\\)?\\]?(?:\\s*=|\\s|/|$)`, 'i').test(tag.text)
const valueOf = (tag: Tag, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*(?:"([^"]*)"|'([^']*)'|\`([^\`]*)\`|([^}]*))\\s*\\})`, 'i').exec(tag.text)
  return m ? (m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? m[6] ?? '') : null
}
const isNamed = (tag: Tag): boolean => has(tag, 'aria-label') || has(tag, 'aria-labelledby') || has(tag, 'title')
/** A component gets what it is given: nobody can say from here. */
const passesOn = (tag: Tag): boolean => /\{\s*\.\.\./.test(tag.text) || /\bv-bind\s*=/.test(tag.text)

const CLICKS = /(?:^|\s)(?:onClick|onclick|@click(?:\.\w+)*|v-on:click(?:\.\w+)*|\(click\)|on:click(?:\|\w+)*|onMouseDown|ng-click|wire:click(?:\.\w+)*|x-on:click(?:\.\w+)*)\s*=/
const KEYS = /(?:^|\s)(?:onKey(?:Down|Up|Press)|onkey\w+|@key\w+(?:\.\w+)*|v-on:key\w+(?:\.\w+)*|\(key\w+(?:\.\w+)*\)|on:key\w+|ng-key\w+)\s*=/
const HOVERS = /(?:^|\s)(?:onMouse(?:Enter|Over)|onmouse(?:enter|over)|@mouse(?:enter|over)|\(mouse(?:enter|over)\)|on:mouse(?:enter|over)|onPointerEnter)\s*=/
const DRAGS = /(?:^|\s)(?:draggable(?:\s*=\s*(?:"true"|\{true\}))?|onDrag(?:Start|Over)|@dragstart|\(dragstart\)|cdkDrag)(?=[\s=/]|$)/
/** Tags that do nothing by themselves. */
const PLAIN = /^(?:div|span|li|td|tr|p|img|svg|section|article|i|b|em|strong|h[1-6]|ul|figure)$/
const REACHED = /^(?:button|a|input|select|textarea|summary|label|option)$/i
const ICON = /(?:^|\.)(?:svg|i|img|image)$|Icon$|^Icon|^[A-Z]\w*(?:Outlined|Filled|Solid)$/i

/** What stands between a tag and its end, without the tags in it. */
function insideOf(text: string, tag: Tag): string | null {
  if (tag.isClosed) return ''
  const close = text.indexOf(`</${tag.name}`, tag.end)
  return close === -1 || close - tag.end > 2_000 ? null : text.slice(tag.end, close)
}
/** Nothing in it that is read out: only signs, or pictures without words. */
function saysNothing(inside: string): boolean {
  const names = [...inside.matchAll(/<([A-Za-z][\w.:-]*)([^>]*)>/g)]
  if (names.some(([, name, more]) => !ICON.test(name!) || /\b(?:aria-label|alt|title)\s*=\s*(?!["']["'])/.test(more!))) return false
  const words = inside.replace(/<[^>]*>/g, ' ').replace(/&(?:times|#\d+|#x[\da-f]+|nbsp|[lr]aquo|hellip|[lr]arr);/gi, '×')
  // what is put in at run time may be words
  return !/[\p{L}\p{N}]/u.test(words) && !/\{[^}]*[A-Za-z]/.test(words) && (names.length > 0 || /[^\s\w]/.test(words))
}

const NEWS = /\{\s*(?:(?:!\(?|\()\s*)?[\w.?!]{0,80}(?:error|message|success|saved|saving|loading|pending|notice|toast|status|failed|warning)[\w.]{0,80}\s*(?:(?:!==?|===?|>)\s*(?:[\w'"]+\s*)?)?(?:&&|\?)\s*(?:\(\s*)?<|\bv-(?:if|show)\s*=\s*["'][^"']*(?:error|message|success|saved|loading|notice|status)|\*ngIf\s*=\s*["'][^"']*(?:error|message|success|loading|status)|\{[#%]-?\s*if\s+[\w.]*(?:error|message|success|loading)/i
const SPOKEN = /\brole\s*=\s*(?:["'{]*)(?:alert|status|log|progressbar)|\baria-live\b|<output\b/

/** Colours that are too light on white, or text that is made pale. */
const PALE = /(?:^|[^-\w])color\s*:\s*(?:#(?:9|a|b|c|d|e)[\da-f]{2}\b|#(?:9|a|b|c|d|e)[\da-f](?:9|a|b|c|d|e)[\da-f](?:9|a|b|c|d|e)[\da-f]\b|(?:light|silver|dark)gr[ae]y|silver)|\btext-(?:gray|slate|zinc|neutral|stone)-(?:200|300|400)\b|\bplaceholder-(?:gray|slate)-(?:200|300)\b/i
const NO_RING = /\boutline\s*:\s*(?:none|0)\b|(?<![\w-:])outline-none\b/
const RING = /focus(?:-visible|-within)?\s*[:{]|:focus|\bring\b|box-shadow|border-color/i
const BY_COLOUR = /\bclass(?:Name)?\s*=\s*\{(?=([^}?]*\?))\1[^}]*(?:text|bg|border)-(?:red|green|yellow|amber|emerald|rose)-\d+|\bcolor\s*:\s*\w+[^;,}]*\?\s*['"](?:red|green|orange)['"]/

/** `null`: no page and no style, so nothing of it is seen. */
export type PageKind = 'page' | 'script' | 'style' | null
const PAGE_ENDINGS: ReadonlySet<string> = new Set(['tsx', 'jsx', 'vue', 'svelte', 'astro', 'html', 'htm', 'twig', 'jinja', 'jinja2', 'j2', 'ejs', 'hbs', 'mustache', 'gotmpl', 'tmpl', 'ftl', 'pug', 'njk', 'liquid', 'erb', 'php', 'phtml', 'cshtml', 'razor', 'aspx', 'ascx', 'jsp', 'jspx', 'heex', 'marko', 'mdx'])
/** Pages that no pattern here can read; what they are is said, so that nobody takes silence for a good sign. */
const OTHER_PAGES: Readonly<Record<string, string>> = { swift: 'Swift', dart: 'Dart', xaml: 'XAML', storyboard: 'Interface Builder', xib: 'Interface Builder', qml: 'QML', ui: 'Qt', fxml: 'JavaFX' }
export const otherPageOf = (ending: string): string | null => OTHER_PAGES[ending] ?? null

export function pageKindOf(path: string, ending: string): PageKind {
  if (path.toLowerCase().endsWith('.blade.php') || PAGE_ENDINGS.has(ending)) return 'page'
  if (/^(?:css|scss|sass|less|pcss|styl)$/.test(ending)) return 'style'
  return /^(?:[cm]?[jt]s|py|rb)$/.test(ending) ? 'script' : null
}

/** What makes a file with code one of pages: it writes tags. */
const WRITES_TAGS = /<(?:div|button|input|img|a|span|form|dialog|label|select|table)\b[^<>]{0,400}>/

/** Whether there is a page, a part of one, or a style in this file. */
export const hasPage = (text: string, kind: PageKind): boolean => kind !== 'script' || WRITES_TAGS.test(text)

export function barrierPlaces(text: string, kind: Exclude<PageKind, null>, max = 200): Mark[] {
  const marks = new Marks(max * 2)
  const lines = text.split(/\r\n|\n|\r/)
  if (!hasPage(text, kind)) return []
  if (kind !== 'style') {
    const tags = tagsOf(text)
    const labelled = new Set([...text.matchAll(/\b(?:htmlFor|for)\s*=\s*(?:\{\s*)?["'`]?([\w$.:-]+)/g)].map(([, id]) => id!))
    let level = 0
    let labels: Array<{ from: number; to: number }> | null = null
    const inLabel = (tag: Tag): boolean => {
      labels ??= [...text.matchAll(/<(?:label|Label)\b[^>]*>/g)].flatMap((m) => {
        const to = text.indexOf('</', m.index + m[0].length) === -1 ? -1 : text.toLowerCase().indexOf('</label', m.index)
        return to === -1 ? [] : [{ from: m.index, to }]
      })
      return labels.some(({ from, to }) => tag.end > from && tag.end <= to)
    }
    for (const tag of tags) {
      const { name, line } = tag
      const plain = name.toLowerCase()
      const isHidden = valueOf(tag, 'aria-hidden') === 'true' || /\baria-hidden(?:\s|\/|$)/.test(tag.text)
      if ((plain === 'img' || /^(?:Image|NextImage|Avatar)$/.test(name) || (plain === 'input' && valueOf(tag, 'type') === 'image')) && !has(tag, 'alt') && !isNamed(tag) && !isHidden && !passesOn(tag)) marks.add(line, 'no_name')
      if (plain === 'iframe' && !has(tag, 'title') && !passesOn(tag)) marks.add(line, 'no_name')
      if (PLAIN.test(name) && CLICKS.test(tag.text) && !passesOn(tag)) {
        const isReached = /\btabindex\b/i.test(tag.text) && KEYS.test(tag.text)
        if (!isReached || !has(tag, 'role')) marks.add(line, 'no_keyboard')
      }
      if (plain === 'a' && CLICKS.test(tag.text) && (!has(tag, 'href') || /^(?:#|javascript:)/.test(valueOf(tag, 'href') ?? 'x')) && !has(tag, 'to') && !passesOn(tag)) marks.add(line, 'no_keyboard')
      if (DRAGS.test(tag.text)) marks.add(line, 'no_keyboard')
      if ((plain === 'button' || plain === 'a' || /(?:^Icon)?Button$/.test(name)) && !isNamed(tag) && !passesOn(tag)) {
        const inside = insideOf(text, tag)
        if (inside !== null && (inside === '' ? /^Icon/.test(name) || /\bicon\s*=/.test(tag.text) : saysNothing(inside))) marks.add(line, 'no_name')
      }
      if (/^(?:input|select|textarea)$/.test(name) && !/^(?:hidden|submit|button|reset|image)$/.test(valueOf(tag, 'type') ?? '') && !isNamed(tag) && !passesOn(tag)) {
        const id = valueOf(tag, 'id')
        if (!(id && labelled.has(id)) && !inLabel(tag)) marks.add(line, 'field_without_label')
      }
      const tab = valueOf(tag, 'tabindex')
      if (tab !== null && /^[1-9]/.test(tab.trim())) marks.add(line, 'focus_lost')
      if (tab !== null && tab.trim() === '-1' && REACHED.test(name)) marks.add(line, 'no_keyboard')
      if (/\brole\s*=\s*["'{]+(?:alert)?dialog/.test(tag.text) || /^(?:dialog)$/i.test(name) || (/^(?:div|section)$/.test(plain) && /\b(?:modal|overlay|backdrop|drawer|popup)\b/i.test(valueOf(tag, 'class(?:Name)?') ?? ''))) marks.add(line, 'focus_lost')
      if (/\bautofocus\b/i.test(tag.text)) marks.add(line, 'focus_lost')
      if (plain === 'html' && !has(tag, 'lang')) marks.add(line, 'wrong_structure')
      const heading = /^h([1-6])$/.exec(plain)
      if (heading) {
        const now = Number(heading[1])
        if (level > 0 && now > level + 1) marks.add(line, 'wrong_structure')
        level = now
      }
      if (/^(?:div|span|p)$/.test(plain) && /\bclass(?:Name)?\s*=\s*["'{`]+[^"'`}]*\b(?:heading|page-title|section-title|text-(?:2|3|4)xl)\b/.test(tag.text) && !has(tag, 'role')) marks.add(line, 'wrong_structure')
      if (plain === 'table' && !/<th\b|<thead\b|TableHead/.test(text.slice(tag.end, tag.end + 3_000))) marks.add(line, 'wrong_structure')
      if (HOVERS.test(tag.text) && !/onFocus|@focus|on:focus|\(focus/i.test(tag.text)) marks.add(line, 'only_seen')
      if (/^(?:video|audio)$/.test(plain) && !/<track\b/.test(text.slice(tag.end, tag.end + 1_500))) marks.add(line, 'only_seen')
    }
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.slice(0, 1_000)
      const near = `${line}\n${lines[i + 1]?.slice(0, 600) ?? ''}\n${lines[i + 2]?.slice(0, 600) ?? ''}`
      const news = NEWS.exec(near)
      if (news && news.index < line.length) {
        // up to the next piece of news, which may be read out though this one is not
        const next = near.slice(news.index + news[0].length)
        const other = NEWS.exec(next)
        if (!SPOKEN.test(near.slice(0, news.index + news[0].length) + (other ? next.slice(0, other.index) : next))) marks.add(i + 1, 'not_announced')
      }
      if (BY_COLOUR.test(line)) marks.add(i + 1, 'only_seen')
    }
  }
  const isRinged = kind === 'style' && /:focus-visible\s*\{|:focus\s*\{[^}]*(?:outline|box-shadow|border)\s*:\s*(?!none|0\b)/.test(text)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.slice(0, 1_000)
    if (NO_RING.test(line) && !isRinged && !(kind !== 'style' && RING.test(line.replace(NO_RING, '')))) marks.add(i + 1, 'focus_lost')
    if (PALE.test(line)) marks.add(i + 1, 'low_contrast')
  }
  return marks.found.sort((a, b) => a.line - b.line).slice(0, max)
}

export interface PageWay {
  line: number
  name: string
}
const ROUTE = /<Route\b[^>]*\bpath\s*=\s*(?:\{\s*)?["'`]([^"'`]*)["'`]|\bpath\s*:\s*["'`]([^"'`]*)["'`]\s*,\s*(?:name|element|component|Component|lazy|children|loader|title)\b/
/** The pages that a file is, or names: by its place as the usual frameworks read it, and by the routes in it. */
export function pagesIn(path: string, lines: readonly string[], kind: PageKind): PageWay[] {
  const found: PageWay[] = []
  for (let i = 0; i < lines.length && found.length < 80; i++) {
    const said = ROUTE.exec(lines[i]!.slice(0, 600))
    if (said) found.push({ line: i + 1, name: said[1] ?? said[2] ?? '' })
  }
  if (found.length > 0 || kind !== 'page') return found
  const own = path.slice(path.lastIndexOf('/') + 1)
  const isPage = /(?:^|\/)(?:pages|views|screens|templates|routes)\//i.test(path) || /^(?:page|index|\+page)\.\w+$/i.test(own) || /(?:Page|View|Screen)\.\w+$/.test(own) || /^\s*<!doctype html|<html\b/im.test(lines.slice(0, 30).join('\n'))
  // a partial, a layout or a building block is part of a page
  return isPage && !/^[_.]|(?:partial|layout|base|component)/i.test(own) ? [{ line: 1, name: path }] : []
}
