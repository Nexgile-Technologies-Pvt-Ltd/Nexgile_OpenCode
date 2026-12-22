/**
 * The definitions in the files of an older .NET system (CIX-2): Visual Basic, Web Forms and Razor pages, XAML, and the
 * XML files of a solution (settings, texts, projects, Entity Framework models). C# is with the other languages of its
 * kind in symbols.ts, whose rules `pageSymbols` is given for the code inside a page.
 *
 * - **Visual Basic** does not tell upper from lower case, and neither do these patterns.
 * - **A page** defines its class (the `Inherits`, `Class` or `Service` of its directive, `x:Class` in XAML), its controls
 *   that have an ID, and the handlers its controls name (`OnClick="btnSave_Click"`), each with its control. Tags are read
 *   whole, so an attribute is found on whatever line it stands.
 * - **A page and its code file belong together**: `Order.aspx` with `Order.aspx.vb`, or the file its directive names
 *   (`CodeBehind`, `CodeFile`), as `codeFilesOf` says. The index names the one with a hit of the other.
 *
 * Browser-safe and free of Node imports.
 */
import type { CodeSymbol, SymbolKind } from './symbols.ts'

/** Visual Basic's letters, with the brackets around a name that is also a word of the language. */
const VB_NAME = String.raw`(\[[\p{L}_][\p{L}\p{N}_]{0,120}\]|[\p{L}_][\p{L}\p{N}_]{0,120})`
/** Attributes in front of a definition: `<WebMethod(), ScriptMethod()>`. */
const VB_ATTRIBUTES = String.raw`(?:<[^<>\r\n]{0,300}>\s*){0,4}`
const VB_MODIFIERS = String.raw`(?:(?:public|private|protected|friend|shared|shadows|partial|mustinherit|notinheritable|overridable|overrides|mustoverride|notoverridable|overloads|default|readonly|writeonly|async|iterator|widening|narrowing|withevents|static)\s+){0,8}`
const vb = (words: string, kind: SymbolKind) => ({ re: new RegExp(String.raw`^\s*${VB_ATTRIBUTES}${VB_MODIFIERS}(?:${words})\s+${VB_NAME}`, 'iu'), kind })

const VB_RULES: ReadonlyArray<{ re: RegExp; kind: SymbolKind }> = [
  vb('class', 'class'),
  vb('module', 'module'),
  vb('structure', 'class'),
  vb('interface', 'interface'),
  vb('enum', 'enum'),
  vb('property', 'method'),
  vb(String.raw`(?:declare\s+(?:(?:ansi|unicode|auto)\s+)?)?(?:sub|function)`, 'method'),
  vb(String.raw`delegate\s+(?:sub|function)`, 'type'),
  { re: new RegExp(String.raw`^\s*namespace\s+((?:global\.)?[\p{L}_][\p{L}\p{N}_.]{0,200})`, 'iu'), kind: 'module' },
]

/** One line's definition in Visual Basic. `Sub New` has the name of every other constructor, so it is none. */
export function visualBasicSymbol(line: string, at: number): CodeSymbol | null {
  for (const rule of VB_RULES) {
    const name = rule.re.exec(line)?.[1]?.replace(/^\[|\]$/g, '')
    if (name) return name.toLowerCase() === 'new' ? null : { name, kind: rule.kind, line: at }
  }
  return null
}

const LINE_CHARS = 2_000

export function visualBasicSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  for (let i = 0; i < lines.length; i++) {
    if (lines[i]!.length > LINE_CHARS) continue
    const symbol = visualBasicSymbol(lines[i]!, i + 1)
    if (symbol) out.push(symbol)
  }
  return out
}

// ── tags ────────────────────────────────────────────────────────────────────

/** Longest tag read. A grid's own tag has its styles in it; its columns are tags of their own. */
const TAG_CHARS = 8_000
const ATTRIBUTE_RE = /(?<![\w:.-])([a-z_][\w:.-]{0,80})\s{0,50}=\s{0,50}(?:"([^"]*)"|'([^']*)')/gi

interface Attribute {
  /** As written. */
  name: string
  value: string
  /** 1-based. */
  line: number
}

interface Tag {
  name: string
  line: number
  /** The first attribute of this name, in no case. */
  get(name: string): string | undefined
  attributes: readonly Attribute[]
  /** The offset after the tag. */
  end: number
}

/**
 * Calls `each` for every tag of `text` that opens an element, and for a page's directives (`<%@ … %>`, name `%@`). What
 * stands in comments and in blocks of code is skipped; a `>` inside quotes does not end a tag. `each` can answer the
 * offset to go on from: the end of a script, whose text is code.
 */
function eachTag(text: string, each: (tag: Tag) => number | void): void {
  let line = 1
  let counted = 0
  const lineAt = (offset: number): number => {
    for (let i = text.indexOf('\n', counted); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++
    counted = Math.max(counted, offset)
    return line
  }
  const skipTo = (from: number, end: string): number => {
    const at = text.indexOf(end, from)
    return at < 0 ? text.length : at + end.length
  }
  for (let at = text.indexOf('<'); at >= 0; ) {
    let next = at + 1
    const directive = text.startsWith('<%@', at)
    if (text.startsWith('<%--', at)) next = skipTo(at, '--%>')
    else if (text.startsWith('<!--', at)) next = skipTo(at, '-->')
    else if (!directive && text[at + 1] === '%') next = skipTo(at, '%>')
    else if (directive || /[a-z_]/i.test(text[at + 1] ?? '')) {
      const end = tagEnd(text, at + (directive ? 3 : 1))
      if (end > 0) {
        const source = text.slice(at, end)
        const start = lineAt(at)
        const attributes: Attribute[] = []
        let seen = 0
        let below = 0
        for (const m of source.matchAll(ATTRIBUTE_RE)) {
          for (let i = source.indexOf('\n', seen); i >= 0 && i < m.index; i = source.indexOf('\n', i + 1)) below++
          seen = m.index
          attributes.push({ name: m[1]!, value: m[2] ?? m[3] ?? '', line: start + below })
        }
        const name = directive ? '%@' : /^<([\w:.-]{1,200})/.exec(source)![1]!
        next = each({ name, line: start, attributes, end, get: wanted => attributes.find(a => a.name.toLowerCase() === wanted)?.value }) ?? end
      }
    }
    at = text.indexOf('<', next)
  }
}

/** The offset after the `>` that ends the tag whose name starts at `from`; -1 when it does not end. */
function tagEnd(text: string, from: number): number {
  const last = Math.min(text.length, from + TAG_CHARS)
  let quote = ''
  for (let i = from; i < last; i++) {
    const c = text[i]!
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '"' || c === "'") quote = c
    else if (c === '>') return i + 1
    else if (c === '<') return -1
  }
  return -1
}

/** The last part of a type's full name, without its assembly and its type arguments: `Shop.Web.OrderPage, Shop` → `OrderPage`. */
const typeName = (full: string): string => /([\p{L}_][\p{L}\p{N}_]{0,120})(?:`\d+)?$/u.exec(full.split(',')[0]!.split('<')[0]!.trim())?.[1] ?? ''

const IDENTIFIER_RE = /^[\p{L}_][\p{L}\p{N}_]{0,120}$/u

// ── pages ───────────────────────────────────────────────────────────────────

const PAGE_RE = /\.(?:aspx|ascx|master|asax|ashx|asmx|svc|cshtml|vbhtml|razor|xaml)$/i
/** Files that are a directive and then code from the first line on. */
const CODE_PAGE_RE = /\.(?:ashx|asmx|svc)$/i
const RAZOR_RE = /\.(?:cshtml|vbhtml|razor)$/i

/** Whether the file is a page (or a window, a handler, a service) that can have its code in a file of its own. */
export const isDotnetPage = (path: string): boolean => PAGE_RE.test(path)

/**
 * Where the code of `page` can be, the likeliest first: the file its directive names (`codeFile`, from the page's folder,
 * or with `~/` from the site's root, which is one of the folders above), and the page's name with `.vb` or `.cs`.
 */
export function codeFilesOf(page: string, codeFile: string | undefined): string[] {
  const out: string[] = []
  const folders = page.split('/').slice(0, -1)
  const named = codeFile?.trim().replace(/\\/g, '/')
  if (named) {
    const fromRoot = /^~?\//.test(named)
    const rest = named.replace(/^~?\/+/, '')
    for (let up = folders.length; up >= 0; up--) {
      const parts = folders.slice(0, up)
      let outside = false
      for (const part of rest.split('/')) {
        if (part === '..') outside ||= parts.pop() === undefined
        else if (part !== '.' && part !== '') parts.push(part)
      }
      if (!outside) out.push(parts.join('/'))
      if (!fromRoot) break
    }
  }
  return [...out, `${page}.vb`, `${page}.cs`]
}

/** What a page's own code is read with: Visual Basic's rules first, then C#'s. */
type CodeReader = (line: string, at: number) => CodeSymbol | null

/** The lines of `lines` that are code of the page: in `<script runat="server">`, `@code { … }`, or all after a directive. */
function codeOf(path: string, lines: readonly string[], scripts: ReadonlyArray<{ from: number; to: number }>, read: CodeReader): CodeSymbol[] {
  const out: CodeSymbol[] = []
  const take = (from: number, to: number) => {
    for (let i = from; i <= to && i <= lines.length; i++) {
      const line = lines[i - 1]!
      const symbol = line.length > LINE_CHARS ? null : read(line, i)
      if (symbol) out.push(symbol)
    }
  }
  if (CODE_PAGE_RE.test(path)) take(1, lines.length)
  else for (const s of scripts) take(s.from, s.to)
  if (!RAZOR_RE.test(path)) return out
  const basic = /\.vbhtml$/i.test(path)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.length > LINE_CHARS) continue
    const at = i + 1
    // `@code {` of a component, `@functions {` of a page; `@Functions … End Functions` of a page in Visual Basic
    const block = /^\s*@(?:code|functions)\b\s*(?:$|\{)/i.test(line)
    if (block && (basic || line.includes('{') || /^\s*\{/.test(lines[i + 1] ?? ''))) {
      const end = basic ? endOfBasicBlock(lines, i) : endOfBraces(lines, i)
      take(at, end)
      i = end - 1
      continue
    }
    const route = /^\s*@page\s+"([^"]{1,300})"/.exec(line)
    if (route) out.push({ name: route[1]!, kind: 'page', line: at })
    const model = /^\s*@(?:model|modeltype|inherits)\s+([\p{L}_][\p{L}\p{N}_.<>,\s?[\]]{0,300})$/iu.exec(line)
    const type = model ? typeName(model[1]!.replace(/[?[\]\s]+$/, '')) : ''
    if (type) out.push({ name: type, kind: 'type', line: at })
    const helper = /^\s*@helper\s+([\p{L}_][\p{L}\p{N}_]{0,120})\s*\(/iu.exec(line)
    if (helper) out.push({ name: helper[1]!, kind: 'function', line: at })
  }
  return out
}

/** The line where the braces that open at `lines[from]` or just below are closed again; the last line when they are not. */
function endOfBraces(lines: readonly string[], from: number): number {
  let depth = 0
  let opened = false
  for (let i = from; i < lines.length; i++) {
    for (const c of lines[i]!) {
      if (c === '{') {
        depth++
        opened = true
      } else if (c === '}') depth--
    }
    if (opened && depth <= 0) return i + 1
  }
  return lines.length
}

function endOfBasicBlock(lines: readonly string[], from: number): number {
  for (let i = from; i < lines.length; i++) if (/^\s*End\s+(?:Functions|Code)\b/i.test(lines[i]!)) return i + 1
  return lines.length
}

/**
 * The definitions of a Web Forms or Razor page: its class, controls and handlers, and what its own code defines, read by
 * `cSharp` where Visual Basic's rules find nothing.
 */
export function pageSymbols(path: string, lines: readonly string[], cSharp: CodeReader): CodeSymbol[] {
  const text = lines.join('\n')
  const out: CodeSymbol[] = []
  const scripts: Array<{ from: number; to: number }> = []
  const webForms = !RAZOR_RE.test(path)
  if (webForms) {
    let scanned = 0
    let ends = 1
    eachTag(text, tag => {
      if (tag.name === '%@') {
        const type = typeName(tag.get('inherits') ?? tag.get('class') ?? tag.get('service') ?? tag.get('classname') ?? '')
        const codeFile = tag.get('codefile') ?? tag.get('codebehind')
        if (type && !out.some(s => s.kind === 'class')) out.push({ name: type, kind: 'class', line: tag.line, ...(codeFile && codeFile.length <= 300 ? { codeFile } : {}) })
        return
      }
      if (tag.get('runat')?.toLowerCase() !== 'server') return
      if (tag.name.toLowerCase() === 'script') {
        const end = /<\/script/gi
        end.lastIndex = tag.end
        const to = end.exec(text)?.index ?? text.length
        for (let i = text.indexOf('\n', scanned); i >= 0 && i < to; i = text.indexOf('\n', i + 1)) ends++
        scanned = Math.max(scanned, to)
        scripts.push({ from: tag.line, to: ends })
        return to
      }
      const id = tag.attributes.find(a => a.name.toLowerCase() === 'id')
      if (id && IDENTIFIER_RE.test(id.value)) out.push({ name: id.value, kind: 'control', line: id.line })
      for (const a of tag.attributes) {
        // `OnClientClick` is JavaScript for the browser
        if (!/^on(?!client)[a-z]/i.test(a.name) || !IDENTIFIER_RE.test(a.value)) continue
        out.push({ name: a.value, kind: 'handler', line: a.line, ...(id && IDENTIFIER_RE.test(id.value) ? { of: id.value } : {}) })
      }
    })
  }
  out.push(...codeOf(path, lines, scripts, (line, at) => visualBasicSymbol(line, at) ?? cSharp(line, at)))
  return inOrder(out)
}

const inOrder = (symbols: CodeSymbol[]): CodeSymbol[] => symbols.map((s, i) => [s, i] as const).sort((a, b) => a[0].line - b[0].line || a[1] - b[1]).map(([s]) => s)

/** A window or control of WPF, Silverlight, UWP or Xamarin: its class, its named elements and the handlers they name. */
export function xamlSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  eachTag(lines.join('\n'), tag => {
    const type = tag.attributes.find(a => a.name.toLowerCase() === 'x:class')
    if (type && typeName(type.value)) out.push({ name: typeName(type.value), kind: 'class', line: type.line })
    const id = tag.attributes.find(a => a.name.toLowerCase() === 'x:name') ?? tag.attributes.find(a => a.name === 'Name')
    if (id && IDENTIFIER_RE.test(id.value)) out.push({ name: id.value, kind: 'control', line: id.line })
    for (const a of tag.attributes) {
      // the designer's names of handlers, `btnSave_Click`: any other word can be a colour or a style
      if (a === id || a.name.includes(':') || !IDENTIFIER_RE.test(a.value) || !/[^_]_[^_]/.test(a.value)) continue
      out.push({ name: a.value, kind: 'handler', line: a.line, ...(id && IDENTIFIER_RE.test(id.value) ? { of: id.value } : {}) })
    }
  })
  return inOrder(out)
}

// ── the XML files of a solution ─────────────────────────────────────────────

/** What names a definition, by the element: `config` and `settings` files, project files, and Entity Framework's models. */
const XML_NAMES: Record<string, Record<string, SymbolKind>> = {
  settings: { add: 'setting', setting: 'setting' },
  model: { entitytype: 'class', complextype: 'type', enumtype: 'enum', entitycontainer: 'class', functionimport: 'function', function: 'function' },
  project: { target: 'function' },
}

function namedElements(lines: readonly string[], names: Record<string, SymbolKind>): CodeSymbol[] {
  const out: CodeSymbol[] = []
  eachTag(lines.join('\n'), tag => {
    const kind = names[tag.name.toLowerCase().replace(/^.*:/, '')]
    const at = kind ? (tag.attributes.find(a => a.name.toLowerCase() === 'key') ?? tag.attributes.find(a => a.name.toLowerCase() === 'name')) : undefined
    if (kind && at?.value.trim()) out.push({ name: at.value.trim().slice(0, 120), kind, line: at.line })
  })
  return out
}

/** `web.config`, `app.config` and `Settings.settings`: the names of the settings and connection strings. */
export const settingsSymbols = (lines: readonly string[]): CodeSymbol[] => namedElements(lines, XML_NAMES.settings!)
/** An Entity Framework model (`.edmx`): its entities and the stored procedures it calls. */
export const modelSymbols = (lines: readonly string[]): CodeSymbol[] => namedElements(lines, XML_NAMES.model!)

/** A project file: what it builds and its targets. A solution: its projects. */
export function projectSymbols(lines: readonly string[]): CodeSymbol[] {
  const out: CodeSymbol[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    if (line.length > LINE_CHARS) continue
    const name = /^\s*<AssemblyName>\s*([^<>$]{1,120}?)\s*<\/AssemblyName>/i.exec(line)?.[1] ?? /^Project\("\{[^"]{1,60}\}"\)\s*=\s*"([^"]{1,120})"/i.exec(line)?.[1]
    if (name) out.push({ name, kind: 'module', line: i + 1 })
  }
  return inOrder([...out, ...namedElements(lines, XML_NAMES.project!)])
}

interface ResourceEntry {
  name: string
  /** The lines of its element, 1-based. */
  line: number
  end: number
  type: string | undefined
  /** Its value is a file, packed into the text. */
  embedded: boolean
}

/** The `<data>` elements of a `.resx`. */
function resourceEntries(text: string): ResourceEntry[] {
  const out: ResourceEntry[] = []
  let line = 1
  let counted = 0
  const lineAt = (offset: number): number => {
    for (let i = text.indexOf('\n', counted); i >= 0 && i < offset; i = text.indexOf('\n', i + 1)) line++
    counted = Math.max(counted, offset)
    return line
  }
  // an element that does not end is the last one: nothing below it is looked for again
  let open = false
  eachTag(text, tag => {
    if (tag.name !== 'data') return
    const end = open ? -1 : text.indexOf('</data>', tag.end)
    open = end < 0
    out.push({ name: tag.get('name') ?? '', line: tag.line, end: lineAt(end < 0 ? text.length : end), type: tag.get('type'), embedded: tag.get('mimetype') !== undefined })
  })
  return out
}

/** What the designer of a form keeps beside the texts: places and sizes (`btnSave.Location`), and its own lists (`>>btnSave.Name`). */
const isLayout = (entry: ResourceEntry): boolean => /^(?:>|&gt;){2}/.test(entry.name) || (entry.type !== undefined && !entry.embedded && !/ResXFileRef/.test(entry.type))

/** The names of the texts, and of the files, of a `.resx`. */
export function resourceSymbols(lines: readonly string[]): CodeSymbol[] {
  return resourceEntries(lines.join('\n')).filter(e => e.name && !isLayout(e)).map(e => ({ name: e.name.slice(0, 120), kind: 'text' as const, line: e.line }))
}

/**
 * A `.resx` as a reader needs it: names and texts. Null stands for a line of the schema that every such file repeats, of
 * a form's layout, or of an embedded file, whose name stays.
 */
export function readableResources(lines: readonly string[]): (string | null)[] {
  const out: (string | null)[] = lines.map(() => null)
  for (const entry of resourceEntries(lines.join('\n'))) {
    if (isLayout(entry)) continue
    for (let i = entry.line; i <= entry.end && i <= lines.length; i++) {
      const line = lines[i - 1]!
      out[i - 1] = !entry.embedded ? line : i === entry.line ? line.replace(/>.*$/, '>') : null
    }
  }
  return out
}
