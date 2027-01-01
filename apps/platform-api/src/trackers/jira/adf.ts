/**
 * JSY-1: the text of a Jira ticket as Markdown. Jira Cloud gives it in Atlassian's document format, a tree of nodes
 * (https://developer.atlassian.com/cloud/jira/platform/apis/document/structure/); Jira Data Center gives the HTML it
 * shows. Both become HTML that `convertHtml` reads, so a table, a list or a task in a ticket reads as it does in a
 * Confluence page or a Word file.
 *
 * - A mention becomes the person's name, a date its day (`2026-03-14`), a status its words, an emoji its sign.
 * - A picture is its description, or nothing: files of a ticket are JSY-3's.
 * - A card is a link to its address. What a node of an app shows is not in the document: its words stay when it has some,
 *   and else its name says that something was there.
 * - A node nobody told us of is read for what is in it. Nothing in a ticket's text can stop the reading of the ticket.
 */
import { convertHtml } from '@nexgile/file-readers/html'
import { withoutPeopleLinks } from '../azure/texts.ts'

/** A document nested deeper than this is not one a person wrote; the rest of it is left out. */
const MAX_DEPTH = 60

interface Node {
  type: string
  text?: string
  attrs: Record<string, unknown>
  marks: Array<{ type: string; attrs: Record<string, unknown> }>
  content: Node[]
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const attrsOf = (value: Record<string, unknown>) => (isObject(value.attrs) ? value.attrs : {})

function nodeOf(value: unknown, depth: number): Node | null {
  if (!isObject(value) || typeof value.type !== 'string' || depth > MAX_DEPTH) return null
  const children = Array.isArray(value.content) ? value.content : []
  return {
    type: value.type,
    ...(typeof value.text === 'string' ? { text: value.text } : {}),
    attrs: attrsOf(value),
    marks: (Array.isArray(value.marks) ? value.marks : []).flatMap((m) => (isObject(m) && typeof m.type === 'string' ? [{ type: m.type, attrs: attrsOf(m) }] : [])),
    content: children.flatMap((c) => nodeOf(c, depth + 1) ?? []),
  }
}

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const words = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '')
const block = (name: string, inner: string, attributes = '') => `<${name}${attributes}>${inner}</${name}>`
const inside = (node: Node) => node.content.map(html).join('')
const link = (address: string, inner: string) => (address ? `<a href="${escaped(address)}">${inner}</a>` : inner)
const titled = (node: Node) => (words(node.attrs.title).trim() ? block('p', block('strong', escaped(words(node.attrs.title)))) : '')

const MARKS: Record<string, string> = { strong: 'strong', em: 'em', strike: 's', code: 'code' }

function textHtml(node: Node): string {
  let out = escaped(node.text ?? '')
  for (const mark of node.marks) {
    if (MARKS[mark.type]) out = block(MARKS[mark.type]!, out)
    else if (mark.type === 'subsup') out = block(mark.attrs.type === 'sub' ? 'sub' : 'sup', out)
    else if (mark.type === 'link') out = link(words(mark.attrs.href), out)
  }
  return out
}

/** The day of a `date` node, which holds a moment in milliseconds as text. */
function dayOf(timestamp: unknown): string {
  const at = new Date(Number(timestamp))
  return timestamp === '' || timestamp === null || timestamp === undefined || Number.isNaN(at.getTime()) ? '' : at.toISOString().slice(0, 10)
}

const plainText = (node: Node): string => (node.type === 'hardBreak' ? '\n' : (node.text ?? '')) + node.content.map(plainText).join('')

function spans(node: Node): string {
  const of = (name: string) => (Number.isInteger(node.attrs[name]) && Number(node.attrs[name]) > 1 ? ` ${name}="${Number(node.attrs[name])}"` : '')
  return of('colspan') + of('rowspan')
}

function appHtml(node: Node): string {
  const said = words(node.attrs.text).trim()
  if (said) return node.type === 'inlineExtension' ? escaped(said) : block('p', escaped(said))
  const name = words(node.attrs.extensionKey).split(/[/:]/).at(-1)!.replace(/\s+/g, ' ').trim().slice(0, 80)
  const note = `[${escaped(name || 'App')}, not included]`
  return node.type === 'inlineExtension' ? ` ${note} ` : block('p', note)
}

const taskHtml = (item: Node, below: string) => block('li', inside(item) + below, item.attrs.state === 'DONE' ? ' class="checked"' : '')

/** The tasks below a task stand beside it in the document; in HTML they are in it. */
function tasksHtml(list: Node): string {
  const items: string[] = []
  list.content.forEach((node, i) => {
    if (node.type === 'taskList' && i > 0) return
    let below = ''
    for (let next = i + 1; list.content[next]?.type === 'taskList'; next++) below += tasksHtml(list.content[next]!)
    items.push(node.type === 'taskList' ? block('li', tasksHtml(node)) : taskHtml(node, below))
  })
  return block('ul', items.join(''), ' class="inline-task-list"')
}

function html(node: Node): string {
  switch (node.type) {
    case 'text':
      return textHtml(node)
    case 'hardBreak':
      return '<br>'
    case 'paragraph':
    case 'caption':
      return block('p', inside(node))
    case 'heading': {
      const level = Number(node.attrs.level)
      return block(`h${Number.isInteger(level) && level >= 1 && level <= 6 ? level : 6}`, inside(node))
    }
    case 'bulletList':
    case 'decisionList':
      return block('ul', inside(node))
    case 'orderedList':
      return block('ol', inside(node), Number.isInteger(node.attrs.order) && Number(node.attrs.order) !== 1 ? ` start="${Number(node.attrs.order)}"` : '')
    case 'listItem':
      // its first paragraph is the item's own line: a list of lines stays without empty ones between them
      return block('li', node.content.map((child, i) => (i === 0 && child.type === 'paragraph' ? inside(child) : html(child))).join(''))
    case 'decisionItem':
      return block('li', inside(node))
    case 'taskList':
      return tasksHtml(node)
    case 'taskItem':
    case 'blockTaskItem':
      return taskHtml(node, '')
    case 'blockquote':
    case 'panel':
      return block('blockquote', inside(node))
    case 'codeBlock': {
      const language = words(node.attrs.language).replace(/[^\w#+.-]/g, '')
      return block('pre', block('code', escaped(plainText(node)), language ? ` class="language-${language}"` : ''))
    }
    case 'rule':
      return '<hr>'
    case 'expand':
    case 'nestedExpand':
      return block('div', titled(node) + inside(node))
    case 'table':
      return block('table', block('tbody', inside(node)))
    case 'tableRow':
      return block('tr', inside(node))
    case 'tableHeader':
      return block('th', inside(node), spans(node))
    case 'tableCell':
      return block('td', inside(node), spans(node))
    case 'media':
    case 'mediaInline':
      return words(node.attrs.alt).trim() ? block('span', escaped(words(node.attrs.alt))) : ''
    case 'mediaSingle':
    case 'mediaGroup':
      return block('div', inside(node))
    case 'inlineCard':
    case 'blockCard':
    case 'embedCard': {
      const address = words(node.attrs.url) || (isObject(node.attrs.data) ? words(node.attrs.data.url) : '')
      const card = link(address, escaped(address))
      return node.type === 'inlineCard' ? card : block('p', card)
    }
    case 'mention': {
      const name = words(node.attrs.text).replace(/^@/, '').trim()
      return escaped(name || 'somebody')
    }
    case 'emoji':
      return escaped(words(node.attrs.text) || words(node.attrs.shortName))
    case 'date':
      return escaped(dayOf(node.attrs.timestamp))
    case 'status':
      return escaped(words(node.attrs.text))
    // what the editor shows while a place is empty
    case 'placeholder':
      return ''
    case 'extension':
    case 'inlineExtension':
      return appHtml(node)
    default:
      return node.text === undefined ? block('div', inside(node)) : textHtml(node)
  }
}

/** The Markdown of a value in Atlassian's document format; a field that was never filled is null. */
export function adfToMarkdown(value: unknown): string {
  // fields of one line, and old values, are plain text
  if (typeof value === 'string') return convertHtml(value.split(/\r?\n/).map((line) => block('p', escaped(line))).join(''), { isQuick: true }).markdown
  const doc = nodeOf(value, 0)
  return doc ? convertHtml(inside(doc), { isQuick: true }).markdown : ''
}

/** Jira Data Center's own HTML of a text. A mention is a link to the person there: only the name stays. */
export function renderedToMarkdown(rendered: unknown): string {
  if (typeof rendered !== 'string' || rendered.trim() === '') return ''
  const plain = withoutPeopleLinks(rendered, /\bclass="[^"]*\buser-hover\b/).replace(/<pre class="code-([\w#+.-]+)">/g, '<pre class="language-$1">')
  return convertHtml(plain, { isQuick: true }).markdown
}
