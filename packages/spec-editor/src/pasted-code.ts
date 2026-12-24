/**
 * A `<pre>` of pasted HTML as a fenced code block's text and language (EDT-5): the page's highlighting goes, a `<br>`
 * and a line that is an element of its own (`<div>`, `<li>`, a table's row) end a line, and the language is the one its
 * classes name (`language-java`, `lang-java`, GitHub's `highlight-source-java`, highlight.js' `hljs java`), or a wiki's
 * highlighter (Confluence: `brush: java`).
 */

/** What is read of an element: the web's `Element` has these. */
export interface PreElement {
  readonly nodeType: number
  readonly nodeName: string
  readonly nodeValue: string | null
  readonly childNodes: ArrayLike<PreElement>
  readonly parentNode?: PreElement | null
  getAttribute?(name: string): string | null
}

const LINES = new Set(['DIV', 'P', 'LI', 'TR'])

function append(node: PreElement, text: string): string {
  if (node.nodeType === 3) return text + (node.nodeValue ?? '')
  if (node.nodeType !== 1) return text
  if (node.nodeName.toUpperCase() === 'BR') return `${text}\n`
  const line = LINES.has(node.nodeName.toUpperCase())
  let read = line && text !== '' && !text.endsWith('\n') ? `${text}\n` : text
  const before = read
  for (const child of Array.from(node.childNodes)) read = append(child, read)
  // an empty line's element is a line too
  return line && !(read !== before && read.endsWith('\n')) ? `${read}\n` : read
}

/** The code of a `<pre>`, without the line end before its closing tag. */
export function codeOfPre(pre: PreElement): string {
  let text = ''
  for (const child of Array.from(pre.childNodes)) text = append(child, text)
  return text.replace(/\r\n?/g, '\n').replace(/^\n/, '').replace(/\n$/, '')
}

/** GitHub's names of a language that a fence writes otherwise. */
const HIGHLIGHT_NAMES: Readonly<Record<string, string>> = { shell: 'sh', js: 'js', ts: 'ts', 'cs': 'csharp', 'c++': 'cpp', 'viml': 'vim', 'text-html-basic': 'html', 'text-xml': 'xml' }

function languageOfClasses(classes: string): string {
  const named = /(?:^|\s)(?:language|lang)-([A-Za-z0-9+#._-]+)/.exec(classes)?.[1]
  if (named) return named
  const github = /(?:^|\s)highlight-(?:source-([A-Za-z0-9+#._-]+)|(text-html-basic|text-xml))/.exec(classes)
  if (github) return HIGHLIGHT_NAMES[github[1] ?? github[2]!] ?? github[1] ?? ''
  if (/(?:^|\s)hljs(?:\s|$)/.test(classes)) return classes.split(/\s+/).find(name => name !== '' && name !== 'hljs' && !name.includes('-')) ?? ''
  return ''
}

/** The language the classes of a `<pre>`, of its `<code>` or of the box around it name, else empty. */
export function languageOfPre(pre: PreElement): string {
  const code = Array.from(pre.childNodes).find(child => child.nodeType === 1 && child.nodeName.toUpperCase() === 'CODE')
  for (const element of [code, pre, pre.parentNode]) {
    const named = languageOfClasses(element?.getAttribute?.('class') ?? '') || /\bbrush:\s*([A-Za-z0-9+#._-]+)/.exec(element?.getAttribute?.('data-syntaxhighlighter-params') ?? '')?.[1]
    const language = (named ?? '').toLowerCase()
    if (/^[a-z0-9][a-z0-9+#._-]{0,31}$/.test(language) && !['none', 'plaintext', 'text', 'nohighlight'].includes(language)) return language
  }
  return ''
}
