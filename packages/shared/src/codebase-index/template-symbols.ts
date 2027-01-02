/**
 * The definitions in pages and templates (CIX-3): JSP and its tag files, GSP, FreeMarker, Velocity and Facelets, the
 * templates of Ruby, JavaScript, PHP, Python, Liquid and ColdFusion, and the pages of Salesforce (CIX-7).
 *
 * Three things are kept of a page, because people ask for them and a page has no other names:
 *
 * - **Its conditions that are rules.** "Only managers see the button" is written in the page, not in the service behind
 *   it: a condition that asks for a role or a right, or compares with a value (`order.total > 500`, `status == 'DRAFT'`).
 *   A condition that only asks if there is something to show (`not empty orders`, `loop.first`, `lang == 'en'`) is none
 *   (`isRule`).
 * - **Its forms**, by where they are sent, with the names of their fields.
 * - **What it defines**: the methods of `<%! … %>`, macros and functions.
 *
 * A page without a rule has at most one symbol for each of its forms. What a page includes and the names of fields
 * outside a form are found as every other word of it. `codeOf` reads the code inside `<%! … %>` and beside Blade.
 *
 * Browser-safe and free of Node imports.
 */
import { eachTag, type Tag } from './markup.ts'
import type { CodeSymbol } from './symbols.ts'
import { splitIdentifier } from './tokenize.ts'

/** What reads a line of another language: of Java in a declaration, of PHP in Blade. */
type CodeReader = (line: string, at: number) => CodeSymbol | null

const NAME_CHARS = 120
/** Longest condition read, and longest text in the brackets of a form. */
const CONDITION_CHARS = 500
const FORM_CHARS = 2_000
const FIELDS_MAX = 40
const LINE_CHARS = 2_000

// ── which conditions are rules ──────────────────────────────────────────────

/** Words of a name that speak of who may do what, and of limits. */
const RULE_WORDS: ReadonlySet<string> = new Set([
  'role', 'roles', 'permission', 'permissions', 'permitted', 'privilege', 'privileges', 'authority', 'authorities', 'authorized', 'authorised',
  'authorize', 'authorization', 'authenticated', 'granted', 'grant', 'allow', 'allowed', 'allows', 'forbidden', 'can', 'cannot', 'may', 'access', 'manager',
  'managers', 'admin', 'admins', 'administrator', 'superuser', 'supervisor', 'approver', 'moderator', 'owner', 'owns', 'staff', 'guest',
  'anonymous', 'editable', 'locked', 'eligible', 'expired', 'overdue', 'enabled', 'limit', 'max', 'maximum', 'min', 'minimum', 'threshold', 'quota',
])
/** Words of what a condition of the page itself asks about: which tab is open, which language, whether there is a message. */
const DISPLAY_WORDS: ReadonlySet<string> = new Set([
  'tab', 'tabs', 'page', 'menu', 'nav', 'navigation', 'lang', 'language', 'locale', 'theme', 'layout', 'browser', 'device', 'mode', 'action',
  'method', 'error', 'errors', 'message', 'messages', 'msg', 'flash', 'sort', 'direction', 'dir',
])
const COUNTING_WORDS: ReadonlySet<string> = new Set([
  'size', 'length', 'len', 'count', 'index', 'index0', 'loop', 'forloop', 'iterator', 'first', 'last', 'even', 'odd', 'velocitycount', 'i', 'j', 'row', 'rows',
])
const COMPARES_RE = /[=!]==?|[<>]=?|\b(?:eq|ne|neq|is|isnt|gt|gte|ge|lt|lte|le|in|contains|includes|equals\w*|notequals?|startswith|endswith|compareto|equal|not_equal|greater\w*|less\w*|if(?:equals?|eq|ne|gt|gte|lt|lte))\b/i
const STRING_RE = /(["'])((?:(?!\1)[^\\]|\\.)*)\1/g
const NO_VALUE_RE = /^(?:true|false|on|off|yes|no|y|n|null|nil|none|undefined|)$/i
const CONSTANT_RE = /\b(?!NULL\b|TRUE\b|FALSE\b|NOT\b|AND\b|EMPTY\b)[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*\b(?<=[A-Z0-9_]{3})/

const wordsOf = (text: string): string[] => [...text.matchAll(/[\p{L}_$][\p{L}\p{N}_$]*/gu)].flatMap(m => splitIdentifier(m[0]).map(w => w.toLowerCase()))

/** Whether a condition of a page is a rule a person would ask about, not a question of how the page looks. */
export function isRule(condition: string): boolean {
  return condition.split(/&&|\|\||\s(?:and|or)\s/i).some(part => {
    const names = wordsOf(part.replace(STRING_RE, ' '))
    // the role or right can also be named in the text: hasRole('MANAGER'), is_granted('ROLE_MANAGER')
    if (names.some(w => RULE_WORDS.has(w))) return true
    if (!COMPARES_RE.test(part) || names.some(w => DISPLAY_WORDS.has(w))) return false
    if ([...part.matchAll(STRING_RE)].some(m => !NO_VALUE_RE.test(m[2]!.trim()))) return true
    const bare = part.replace(STRING_RE, ' ')
    if (CONSTANT_RE.test(bare)) return true
    const number = /(?<![\w.])\d+(?:\.\d+)?(?![\w.])/.exec(bare)?.[0]
    return number !== undefined && !/%\s*\d/.test(bare) && !(names.some(w => COUNTING_WORDS.has(w)) && Number(number) <= 1)
  })
}

const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#34;': '"', '&apos;': "'", '&#39;': "'", '&amp;': '&' }
const unescape = (text: string): string => text.replace(/&(?:lt|gt|quot|#34|apos|#39|amp);/g, e => ENTITIES[e]!)

/** A condition as a name: without the marks around an expression, on one line. */
const conditionText = (raw: string): string => {
  const text = unescape(raw).replace(/\s+/g, ' ').trim()
  const inside = /^(?:[$#%*]!?\{|\{!)([^{}]*)\}$/.exec(text)?.[1] ?? text
  return inside.trim()
}

// ── reading ─────────────────────────────────────────────────────────────────

/** `text` with the same offsets and lines, and spaces for what stands between `open` and `close`. */
function blank(text: string, open: string, close: string): string {
  let at = text.indexOf(open)
  if (at < 0) return text
  const out: string[] = []
  let from = 0
  while (at >= 0) {
    const end = text.indexOf(close, at + open.length)
    const to = end < 0 ? text.length : end + close.length
    out.push(text.slice(from, at), text.slice(at, to).replace(/[^\n]/g, ' '))
    from = to
    at = text.indexOf(open, to)
  }
  out.push(text.slice(from))
  return out.join('')
}

/** The offset of the first `close` from `from` on that is in no quotes and no brackets; -1 when there is none near. */
function endOf(text: string, from: number, close: string, max = CONDITION_CHARS): number {
  let quote = ''
  let depth = 0
  for (let i = from; i < text.length && i < from + max; i++) {
    const c = text[i]!
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
    } else if (depth === 0 && text.startsWith(close, i)) return i
    else if (c === '"' || c === "'") quote = c
    else if (c === '(' || c === '[' || c === '{') depth++
    else if ((c === ')' || c === ']' || c === '}') && depth > 0) depth--
  }
  return -1
}

class Page {
  readonly out: CodeSymbol[] = []
  private readonly starts: number[] = [0]
  /** The form that a field below belongs to. */
  private form: CodeSymbol | null = null

  constructor(readonly text: string) {
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) this.starts.push(i + 1)
  }

  lineAt(offset: number): number {
    let lo = 0
    let hi = this.starts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1
      if (this.starts[mid]! <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }

  condition(raw: string, line: number, options: { word?: string; sure?: boolean } = {}): void {
    const text = conditionText(raw)
    if (!text || text.length > CONDITION_CHARS || !(options.sure || isRule(text))) return
    this.out.push({ name: `${options.word ? `${options.word} ` : ''}${text}`.slice(0, NAME_CHARS), kind: 'condition', line })
  }

  define(name: string, line: number): void {
    this.out.push({ name: name.slice(0, NAME_CHARS), kind: 'function', line })
  }

  /** A form, by the first of `names` that says something. */
  startForm(line: number, ...names: Array<string | undefined>): void {
    this.form = null
    const name = names.map(n => target(n ?? '')).find(n => n !== '')
    if (!name) return
    this.form = { name, kind: 'form', line }
    this.out.push(this.form)
  }

  endForm(): void {
    this.form = null
  }

  field(name: string | undefined): void {
    const wanted = name?.trim() ?? ''
    if (!this.form || !/^[\p{L}][\p{L}\p{N}_.[\]-]{0,80}$/u.test(wanted) || /csrf|^authenticity_token$|^_/i.test(wanted)) return
    const fields = (this.form.fields ??= [])
    if (fields.length < FIELDS_MAX && !fields.includes(wanted)) fields.push(wanted)
  }

  /** What else a form can do, by a button of it that names an action. */
  button(action: string | undefined): void {
    if (action !== this.form?.name) this.field(action)
  }

  result(): CodeSymbol[] {
    return this.out.map((s, i) => [s, i] as const).sort((a, b) => a[0].line - b[0].line || a[1] - b[1]).map(([s]) => s)
  }
}

/**
 * Where a form is sent, as a reader would write it: the page's own address in front goes, and of a call that makes an
 * address (`<c:url value="/orders/approve"/>`, `route('orders.approve')`, `approve_order_path(@order)`) its name stays.
 */
function target(raw: string): string {
  const text = unescape(raw)
    .replace(/<\w+:url\b[^<>]*?\bvalue\s*=\s*["']([^"'<>]*)["'][^<>]*>/gi, '$1')
    .replace(/<\/?\w+:url\b[^<>]*>?/gi, '')
    .replace(/<%=?([^%]*)%>|\{%([^%]*)%\}|\{\{\{?([^{}]*)\}?\}\}|[$#%@]!?\{([^{}]*)\}/g, (_, ...groups: Array<string | undefined>) => {
      const code = (groups.slice(0, 4).find(g => g !== undefined) ?? '').trim()
      const quoted = /["']([^"']+)["']/.exec(code)?.[1]
      if (quoted) return quoted
      const name = code.replace(/\(.*$/s, '').trim()
      return !name || /context_?path|\b(?:ctx|base|root)\w*\b/i.test(code) ? '' : `{${name}}`
    })
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\{([^{}]*)\}$/, '$1')
  return /^(?:#|\?|\/|javascript:.*|form)?$/i.test(text) ? '' : text.slice(0, NAME_CHARS)
}

// ── tags ────────────────────────────────────────────────────────────────────

const localName = (tag: Tag): string => tag.name.slice(tag.name.lastIndexOf(':') + 1).toLowerCase()
const FIELD_TAG_RE = /^(?:cf)?(?:input\w*|select\w*|text|textarea|textfield|inputtext\w*|checkbox\w*|radio\w*|password(?:field)?|hidden(?:field)?|file|multibox)$/
/** A tag of a library that shows its content to some people only: Spring Security, Shiro, and what a team wrote alike. */
const SECURITY_TAG_RE = /^(?:if(?:any|all|not)granted|(?:has|lacks|if|is|not|check)?(?:any|all)?(?:roles?|permissions?|privileges?|authority|authorized|authenticated)|has(?:any|all)(?:roles|permissions)|authorize\w*|accesscontrollist|secured?|restricted|guest|user)$/
const SECURITY_ATTRIBUTES = ['access', 'ifanygranted', 'ifallgranted', 'ifnotgranted', 'url', 'haspermission', 'role', 'roles', 'permission', 'permissions', 'name', 'code', 'value'] as const
/** Struts' `<logic:equal name="user" property="role" value="MANAGER">`. */
const LOGIC_TAGS: Record<string, string> = { equal: '==', notequal: '!=', greaterthan: '>', greaterequal: '>=', lessthan: '<', lessequal: '<=' }

/** A button of Grails, or of the tags a team wrote like it, that names the action its form is sent to. */
const GRAILS_BUTTON_RE = /^g:\w*submit\w*$/i

/** Grails sends a form to an action of a controller: `<g:form controller="order" action="approve">` is `order/approve`. */
const grailsAction = (tag: Tag): string | undefined => [tag.get('controller'), tag.get('action')].filter(Boolean).join('/') || undefined

/** `<g:form><g:actionSubmit action="approve"/>`: only the button says where the form goes. */
function firstButton(form: string): string | undefined {
  let action: string | undefined
  eachTag(form, tag => {
    if (GRAILS_BUTTON_RE.test(tag.name)) action ??= grailsAction(tag)
  })
  return action
}

/** The conditions, forms and fields that the tags of a page hold. */
function readTags(page: Page, coldFusion = false): void {
  const closed = [...page.text.matchAll(/<\/(?:[\w.-]{1,40}:)?(?:cf|upload)?form\s*>/gi)].map(m => m.index)
  let next = 0
  page.endForm()
  eachTag(page.text, tag => {
    for (; next < closed.length && closed[next]! < tag.end; next++) page.endForm()
    const name = localName(tag)
    const named = tag.name.includes(':')
    if (named && /^(?:upload)?form$/.test(name) && tag.name.toLowerCase().startsWith('g:')) {
      page.startForm(tag.line, grailsAction(tag) ?? firstButton(page.text.slice(tag.end, closed[next])), tag.get('url'), tag.get('id'), tag.get('name'))
      return
    }
    if (name === 'form' || name === 'cfform') {
      // `action="<c:url value="/orders/approve"/>"`: the quotes inside end the attribute early
      const inner = /\baction\s*=\s*"<\w+:url\s[^<>"]*\bvalue\s*=\s*"([^"<>]*)"/i.exec(tag.source)?.[1]
      page.startForm(tag.line, inner ?? tag.get('action') ?? tag.get('th:action'), tag.get('id'), tag.get('name'), tag.get('modelattribute'), tag.get('commandname'), tag.get('beanname'))
      return
    }
    if (FIELD_TAG_RE.test(name)) page.field(tag.get('name') ?? tag.get('path') ?? tag.get('property') ?? tag.get('id'))
    // JSF names what a form does on its button
    else if (named && /^command(?:button|link)$/.test(name)) page.field(conditionText(tag.get('action') ?? ''))
    else if (GRAILS_BUTTON_RE.test(tag.name)) page.button(grailsAction(tag))
    if (coldFusion && (name === 'cfif' || name === 'cfelseif')) page.condition(tag.source.replace(/^<\w+\s*/, '').replace(/\/?>$/, ''), tag.line)
    else if (coldFusion && name === 'cffunction' && tag.get('name')) page.define(tag.get('name')!, tag.line)
    else if (tag.name.toLowerCase() === 'aura:method' && tag.get('name')) page.define(tag.get('name')!, tag.line)
    if (named) readLibraryTag(page, tag, name)
    for (const a of tag.attributes) {
      const attribute = a.name.toLowerCase()
      if (attribute === 'rendered' || attribute === 'th:if' || (attribute === 'istrue' && tag.name.toLowerCase().startsWith('aura:'))) page.condition(a.value, a.line)
      else if (attribute === 'th:unless') page.condition(a.value, a.line, { word: 'unless' })
      else if (attribute === 'sec:authorize') page.condition(a.value, a.line, { sure: true })
      else if ((attribute === 'disabled' || attribute === 'readonly') && /^(?:[$#%]\{|\{!)/.test(a.value)) page.condition(a.value, a.line, { word: `${attribute} when` })
    }
  })
  page.endForm()
}

/** A tag with a prefix: a condition of JSTL or Struts, or one that asks who the reader is. */
function readLibraryTag(page: Page, tag: Tag, name: string): void {
  const test = tag.get('test')
  if (test !== undefined && /^(?:if|when|elseif)$/.test(name)) {
    page.condition(test, tag.line)
    return
  }
  if (tag.name.toLowerCase().startsWith('logic:')) {
    const subject = [tag.get('name') ?? tag.get('parameter') ?? tag.get('cookie'), tag.get('property')].filter(Boolean).join('.')
    if (LOGIC_TAGS[name] && tag.get('value') !== undefined) page.condition(`${subject} ${LOGIC_TAGS[name]} '${tag.get('value')}'`, tag.line)
    else if (tag.get('role')) page.condition(`role ${tag.get('role')}`, tag.line, { sure: true, ...(name === 'notpresent' ? { word: 'unless' } : {}) })
    return
  }
  if (!SECURITY_TAG_RE.test(name) || /^(?:h|f|form|html|s|c|fmt|fn):/i.test(tag.name)) return
  const found = SECURITY_ATTRIBUTES.map(a => [a, tag.get(a)] as const).find(([, value]) => value?.trim())
  const what = found?.[0] === 'access' ? found[1]! : found ? `${name === 'authorize' ? found[0].replace('ifanygranted', 'any of').replace('ifallgranted', 'all of').replace('ifnotgranted', 'none of') : tag.name.slice(tag.name.lastIndexOf(':') + 1)} ${found[1]}` : tag.name.slice(tag.name.lastIndexOf(':') + 1)
  page.condition(what, tag.line, { sure: true })
}

// ── code between marks ──────────────────────────────────────────────────────

/** Calls `each` with the text between every `open` and `close`, and where it starts. */
function eachBlock(text: string, open: string, close: string, each: (code: string, at: number) => void): void {
  for (let at = text.indexOf(open); at >= 0; ) {
    const from = at + open.length
    const end = text.indexOf(close, from)
    if (end < 0) return
    each(text.slice(from, end), from)
    at = text.indexOf(open, end + close.length)
  }
}

/** `if (…)` of Java and JavaScript. */
function readBraceCode(page: Page, code: string, at: number): void {
  for (const m of code.matchAll(/\bif\s*\(/g)) {
    const from = m.index + m[0].length
    const end = endOf(code, from, ')')
    if (end > 0) page.condition(code.slice(from, end), page.lineAt(at + m.index))
  }
}

const RUBY_FIELD_RE = /\.\s*(?:\w*_field|text_area|check_box|radio_button|\w*select|input)\b[\s(]+:([a-z_]\w*)/gi

/** Ruby: `if can? :approve, @order`, also behind what it guards; and the forms and fields of Rails. */
function readRubyCode(page: Page, code: string, at: number): void {
  let offset = at
  for (const line of code.split('\n')) {
    if (line.length <= LINE_CHARS) {
      const m = /^\s*(?:end\s*(?:;\s*)?)?(if|unless|elsif)\s+(?!\s)(.+?)(?<!\s)(?:\s+then)?\s*$/.exec(line) ?? /\s(if|unless)\s+([^"']*(?:(["'])[^"']*\3[^"']*)*)$/.exec(line)
      if (m) page.condition(m[2]!, page.lineAt(offset), m[1] === 'unless' ? { word: 'unless' } : {})
      const form = /\b(?:\w+_)?form_(?:with|for|tag)\b[\s(]*(.*)$/.exec(line)?.[1]
      if (form !== undefined) {
        const url = /(?:\burl:|:url\s*=>)\s*("[^"]*"|'[^']*'|[\w.@]+)/.exec(form)?.[1]
        const model = /\bmodel:\s*(\[[^\]]*\]|[@\w.]+)/.exec(form)?.[1] ?? /^("[^"]*"|'[^']*'|\[[^\]]*\]|:?[@\w.]+)(?!\w*:)/.exec(form)?.[1]
        page.startForm(page.lineAt(offset), url?.replace(/["']/g, ''), model?.replace(/["']/g, ''))
      }
      for (const f of line.matchAll(RUBY_FIELD_RE)) page.field(f[1])
    }
    offset += line.length + 1
  }
}

/** The methods of `<%! … %>`. Java's rules want `public` or `private` in front, which a page seldom writes. */
const DECLARED_RE = /^\s*(?!return\b|new\b|else\b|throw\b|case\b)(?:[\w<>[\],.?]{1,100}\s+){1,5}([A-Za-z_]\w{0,100})\s*\([^;=]{0,400}\)\s*(?:throws\s[\w.,\s]{1,200})?\{?\s*$/

function readDeclaration(page: Page, code: string, at: number, codeOf: CodeReader): void {
  const first = page.lineAt(at)
  code.split('\n').forEach((line, i) => {
    if (line.length > LINE_CHARS) return
    const symbol = codeOf(line, first + i)
    const name = symbol ? undefined : DECLARED_RE.exec(line)?.[1]
    if (symbol) page.out.push(symbol)
    else if (name) page.out.push({ name, kind: 'method', line: first + i })
  })
}

// ── the languages ───────────────────────────────────────────────────────────

function readJava(page: Page, codeOf: CodeReader): void {
  eachBlock(page.text, '<%', '%>', (code, at) => {
    if (code[0] === '!') readDeclaration(page, ` ${code.slice(1)}`, at, codeOf)
    else if (code[0] !== '@' && code[0] !== '=') readBraceCode(page, code, at)
  })
  // the same in a page that is XML
  eachBlock(page.text, '<jsp:declaration>', '</jsp:declaration>', (code, at) => readDeclaration(page, code, at, codeOf))
  eachBlock(page.text, '<jsp:scriptlet>', '</jsp:scriptlet>', (code, at) => readBraceCode(page, code, at))
  readTags(page)
}

/** Groovy Server Pages (Grails): JSP's marks, with Groovy between them. */
function readGroovyPage(page: Page): void {
  eachBlock(page.text, '<%', '%>', (code, at) => {
    if (code[0] !== '@' && code[0] !== '=') readBraceCode(page, code, at)
  })
  readTags(page)
}

/** The names of the tags and functions that a library of tags (`.tld`) declares. */
function readTagLibrary(page: Page): void {
  let of = ''
  for (const m of page.text.matchAll(/<(\/?)(?:\w{1,20}:)?(tag|tag-file|function|attribute|variable|validator|listener|init-param)\s*>|<(?:\w{1,20}:)?name>\s{0,50}([^<>\s]{1,120})\s{0,50}</g)) {
    if (m[3] === undefined) of = m[1] ? '' : m[2]!
    else if (/^(?:tag|tag-file|function)$/.test(of)) {
      page.define(m[3], page.lineAt(m.index))
      of = ''
    }
  }
}

function readFreeMarker(page: Page): void {
  for (const m of page.text.matchAll(/([<[])#(if|elseif|macro|function)\s/g)) {
    const from = m.index + m[0].length
    const end = endOf(page.text, from, m[1] === '<' ? '>' : ']')
    if (end < 0) continue
    const inside = page.text.slice(from, end)
    if (m[2] === 'if' || m[2] === 'elseif') page.condition(inside, page.lineAt(m.index))
    else if (/^\s*["']?[\w$@]/.test(inside)) page.define(/^\s*["']?([\w$@.-]+)/.exec(inside)![1]!, page.lineAt(m.index))
  }
  // a library of tags called as a macro: <@security.authorize access="hasRole('MANAGER')">
  for (const m of page.text.matchAll(/<@([\w.]{1,80})\s([^<>]{1,500})>/g)) {
    if (!SECURITY_TAG_RE.test(m[1]!.slice(m[1]!.lastIndexOf('.') + 1).toLowerCase())) continue
    const access = /\b(?:access|name|role|permission)\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[2]!)
    const what = m[1]!.slice(m[1]!.lastIndexOf('.') + 1)
    page.condition(access ? (/^authorize/i.test(what) ? (access[1] ?? access[2])! : `${what} ${access[1] ?? access[2]}`) : what, page.lineAt(m.index), { sure: true })
  }
  readTags(page)
}

function readVelocity(page: Page): void {
  for (const m of page.text.matchAll(/#\{?(if|elseif|macro)\}?\s{0,20}\(/g)) {
    const from = m.index + m[0].length
    const end = endOf(page.text, from, ')')
    if (end < 0) continue
    const inside = page.text.slice(from, end)
    if (m[1] !== 'macro') page.condition(inside, page.lineAt(m.index))
    else if (/^\s*[\w-]/.test(inside)) page.define(/^\s*([\w-]+)/.exec(inside)![1]!, page.lineAt(m.index))
  }
  readTags(page)
}

/** Twig, Jinja, Nunjucks and Liquid. */
function readPercentTags(page: Page): void {
  for (const m of page.text.matchAll(/\{%[-~+]?\s*(if|elsif|elseif|elif|unless|macro)\s/g)) {
    const from = m.index + m[0].length
    const end = endOf(page.text, from, '%}')
    if (end < 0) continue
    const inside = page.text.slice(from, end).replace(/\s*[-~+]$/, '')
    const name = m[1] === 'macro' ? /^\s*(\w+)/.exec(inside)?.[1] : undefined
    if (name) page.define(name, page.lineAt(m.index))
    else if (m[1] !== 'macro') page.condition(inside, page.lineAt(m.index), m[1] === 'unless' ? { word: 'unless' } : {})
  }
  // Symfony starts a form with a call
  for (const m of page.text.matchAll(/\{\{-?\s*form_start\(\s*([\w.]{1,80})([^{}]*\{[^{}]*\})?/g)) {
    page.startForm(page.lineAt(m.index), /\baction['"]?\s*:\s*[^,}]*?["']([^"']+)["']/.exec(m[2] ?? '')?.[1], m[1])
  }
  readTags(page)
}

/** Handlebars and Mustache: `{{#if canApprove}}`, `{{#ifEquals role "manager"}}`, `{{#isManager}}`. */
function readMustache(page: Page): void {
  for (const m of page.text.matchAll(/\{\{~?(#\*?|\^|else\s+(?=if\b))\s*([\w@./-]{1,80})([^{}]{0,500})\}\}/g)) {
    const [, mark, word, rest] = m as unknown as [string, string, string, string]
    const line = page.lineAt(m.index)
    if (mark === '#*') {
      const name = /["']([\w./-]+)["']/.exec(rest)?.[1]
      if (word === 'inline' && name) page.define(name, line)
      continue
    }
    if (/^(?:each|with|let|log|lookup|in-element|inline|foreach)$/.test(word)) continue
    const inside = rest.replace(/~$/, '').trim()
    if (word === 'if' || word === 'unless') page.condition(inside, line, word === 'unless' ? { word } : {})
    // a helper of the team's own that compares, or a section that is a flag
    else page.condition(inside ? `${word} ${inside}` : word, line, mark === '^' ? { word: 'unless' } : {})
  }
  readTags(page)
}

/** Laravel's Blade, which is PHP besides. */
function readBlade(page: Page, codeOf: CodeReader): void {
  for (const m of page.text.matchAll(/(?<![\w@])@(if|elseif|unless|can|cannot|canany|elsecan|role|hasrole|hasanyrole|hasallroles|permission|haspermission|auth|guest)\b\s{0,10}(\(?)/gi)) {
    const word = m[1]!
    const line = page.lineAt(m.index)
    const from = m.index + m[0].length
    const end = m[2] ? endOf(page.text, from, ')') : -1
    const inside = end < 0 ? '' : page.text.slice(from, end)
    if (/^(?:if|elseif|unless)$/i.test(word)) page.condition(inside, line, word.toLowerCase() === 'unless' ? { word: 'unless' } : {})
    else if (inside || /^(?:auth|guest)$/i.test(word)) page.condition(inside ? `${word} ${inside}` : word, line, { sure: true })
  }
  page.text.split('\n').forEach((line, i) => {
    const symbol = line.length > LINE_CHARS ? null : codeOf(line, i + 1)
    if (symbol) page.out.push(symbol)
  })
  readTags(page)
}

const ATTRIBUTE_NAME_RE = /(?<![\w-])(action|name|id)['"]?\s*(?:=>|:|=)\s*(?:"([^"]*)"|'([^']*)'|([\w.@/-]+))/g

/** Haml, Slim and Pug, whose lines are the tags. */
function readIndented(page: Page, pug: boolean): void {
  let offset = 0
  for (const line of page.text.split('\n')) {
    const at = offset
    offset += line.length + 1
    if (line.length > LINE_CHARS || /^\s*(?:-#|\/|\/\/)/.test(line)) continue
    const tag = /^\s*%?(form|input|select|textarea)\b(?!\s*[-:]\s)/.exec(line)?.[1]
    if (tag) {
      const open = line.search(/[({]/)
      const close = open < 0 ? -1 : endOf(page.text, at + open + 1, line[open] === '(' ? ')' : '}', FORM_CHARS)
      const inside = open < 0 ? line : page.text.slice(at + open, close < 0 ? at + line.length : close)
      const named = new Map([...inside.matchAll(ATTRIBUTE_NAME_RE)].reverse().map(m => [m[1]!, m[2] ?? m[3] ?? m[4]!] as const))
      if (tag === 'form') page.startForm(page.lineAt(at), named.get('action'), named.get('id'), named.get('name'))
      else page.field(named.get('name'))
      continue
    }
    if (!pug) {
      const code = /^\s*(?:-|=|~|==|[%.#]?[\w.#%-]+(?:[({].*[)}])?=)\s*(.*)$/.exec(line)?.[1]
      if (code) readRubyCode(page, code, at)
      continue
    }
    const mixin = /^\s*mixin\s+([\w-]+)/.exec(line)?.[1]
    if (mixin) page.define(mixin, page.lineAt(at))
    const m = /^\s*(?:-\s*)?(?:(?:\}\s*)?else\s+)?(if|unless)\s+(?!\s)(.*\S)\s*$/.exec(line)
    if (m) page.condition(m[2]!.replace(/(\S)\s*\{$/, '$1').replace(/^\((.*)\)$/, '$1'), page.lineAt(at), m[1] === 'unless' ? { word: 'unless' } : {})
  }
}

/** ColdFusion: its tags, and the functions of a component that is written as script. */
function readColdFusion(page: Page): void {
  page.text.split('\n').forEach((line, i) => {
    const name = line.length > LINE_CHARS ? undefined : /^\s*(?:(?:public|private|package|remote|static|final|abstract)\s+){0,4}(?:[\w.[\]]{1,80}\s+)?function\s+(\w{1,120})\s*\(/i.exec(line)?.[1]
    if (name) page.define(name, i + 1)
  })
  readTags(page, true)
}

interface TemplateLanguage {
  /** Its own comments and those of HTML: what stands in them is none of the page. */
  comments: ReadonlyArray<readonly [string, string]>
  /** The comments that speak of the file itself, not of what the template makes: its own, when nothing else is said. */
  notes?: ReadonlyArray<readonly [string, string]>
  read: (page: Page, codeOf: CodeReader) => void
}

const HTML_COMMENT = ['<!--', '-->'] as const
const JSP_COMMENTS = [['<%--', '--%>'], HTML_COMMENT] as const
const GSP_COMMENTS = [['%{--', '--}%'], ...JSP_COMMENTS] as const
const PERCENT_TAGS: TemplateLanguage = { comments: [['{#', '#}'], ['{% comment %}', '{% endcomment %}'], HTML_COMMENT], read: readPercentTags }
const MUSTACHE: TemplateLanguage = { comments: [['{{!--', '--}}'], ['{{!', '}}'], HTML_COMMENT], read: readMustache }

/** By the language's name in the table of file types. */
const LANGUAGES: Record<string, TemplateLanguage> = {
  'JSP': { comments: JSP_COMMENTS, notes: JSP_COMMENTS, read: readJava },
  'GSP': { comments: GSP_COMMENTS, notes: GSP_COMMENTS, read: readGroovyPage },
  'JSP tag library': { comments: [HTML_COMMENT], notes: [HTML_COMMENT], read: readTagLibrary },
  'Facelets': { comments: [HTML_COMMENT], notes: [HTML_COMMENT], read: page => readTags(page) },
  'Visualforce': { comments: [HTML_COMMENT], notes: [HTML_COMMENT], read: page => readTags(page) },
  'Aura': { comments: [HTML_COMMENT], notes: [HTML_COMMENT], read: page => readTags(page) },
  'FreeMarker': { comments: [['<#--', '-->'], ['[#--', '--]'], HTML_COMMENT], read: readFreeMarker },
  'Velocity': { comments: [['#*', '*#'], ['##', '\n'], HTML_COMMENT], read: readVelocity },
  'ERB': {
    comments: [['<%#', '%>'], HTML_COMMENT],
    read: page => {
      readTags(page)
      eachBlock(page.text, '<%', '%>', (code, at) => readRubyCode(page, code.replace(/^[=-]+/, mark => ' '.repeat(mark.length)).replace(/-$/, ''), at))
    },
  },
  'EJS': {
    comments: [['<%#', '%>'], HTML_COMMENT],
    read: page => {
      readTags(page)
      eachBlock(page.text, '<%', '%>', (code, at) => readBraceCode(page, code, at))
    },
  },
  'Haml': { comments: [], notes: [['-#', '\n']], read: page => readIndented(page, false) },
  'Slim': { comments: [], notes: [['/', '\n']], read: page => readIndented(page, false) },
  'Pug': { comments: [], notes: [['//', '\n']], read: page => readIndented(page, true) },
  'Twig': PERCENT_TAGS,
  'Jinja': PERCENT_TAGS,
  'Liquid': PERCENT_TAGS,
  'Handlebars': MUSTACHE,
  'Mustache': MUSTACHE,
  'Blade': { comments: [['{{--', '--}}'], HTML_COMMENT], read: readBlade },
  'ColdFusion': { comments: [HTML_COMMENT], notes: [['<!---', '--->'], ['/*', '*/'], ['//', '\n']], read: readColdFusion },
}

/** The languages of this file, by their name in the table of file types; Blade is PHP there, by its ending. */
export const TEMPLATE_LANGUAGES: readonly string[] = Object.keys(LANGUAGES)

/** The rules, forms and definitions of a page in `language`; `codeOf` reads its Java or PHP. */
export function templateSymbols(language: string, lines: readonly string[], codeOf: CodeReader): CodeSymbol[] {
  const how = LANGUAGES[language]
  if (!how) return []
  let text = lines.join('\n')
  for (const [open, close] of how.comments) text = blank(text, open, close)
  const page = new Page(text)
  how.read(page, codeOf)
  return page.result()
}

/** The lines of the comments in the first lines of a page that speak of the file itself. */
export function templateComments(language: string, header: readonly string[]): string[] {
  const how = LANGUAGES[language]
  if (!how) return []
  const text = `${header.join('\n')}\n`
  const out: string[] = []
  for (const [open, close] of how.notes ?? how.comments.filter(marks => marks !== HTML_COMMENT)) {
    for (let at = text.indexOf(open); at >= 0; ) {
      const end = text.indexOf(close, at + open.length)
      out.push(...text.slice(at + open.length, end < 0 ? text.length : end).split('\n'))
      at = end < 0 ? -1 : text.indexOf(open, end + close.length)
    }
  }
  return out
}

/**
 * Whether a `.vm` file is a template of Velocity: other programs use the ending too (an assembler's code, a machine's
 * settings). A template has a directive or a reference (`$order.total`, `${total}`); an amount of money is none.
 */
export const isVelocity = (lines: readonly string[]): boolean =>
  lines.some(line => /#\{?(?:set|if|elseif|foreach|macro|parse|include|evaluate|define)\}?\s{0,20}\(|\$!?\{?[A-Za-z]/.test(line))
