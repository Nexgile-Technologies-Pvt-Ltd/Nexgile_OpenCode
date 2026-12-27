const NOT_TEXT = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD'])
const LINE = new Set(['ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'DD', 'DIV', 'DL', 'DT', 'FIGCAPTION', 'FIGURE', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'LI', 'MAIN', 'NAV', 'OL', 'P', 'PRE', 'SECTION', 'TABLE', 'TR', 'UL'])

/** The words of a page: a line for each paragraph, heading and row, the cells of a row apart. Nothing of the page runs. */
export function textOfHtml(html: string): string {
  const parsed = new DOMParser().parseFromString(html, 'text/html')
  const out: string[] = []
  const read = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push((node.nodeValue ?? '').replace(/\s+/g, ' '))
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE || NOT_TEXT.has(node.nodeName)) return
    const isLine = LINE.has(node.nodeName)
    if (isLine || node.nodeName === 'BR') out.push('\n')
    node.childNodes.forEach(read)
    if (isLine) out.push('\n')
    else if (node.nodeName === 'TD' || node.nodeName === 'TH') out.push('\t')
  }
  read(parsed.body)
  return out.join('')
    .replace(/[ ]*\t[ ]*/g, '\t')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
