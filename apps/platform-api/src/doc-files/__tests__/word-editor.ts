/**
 * Edits a Word file as a person does in Word, for the tests of files that come back (SGN-3.3): with tracked changes,
 * comments and their answers, and the marks that Word leaves on the way (`rsid` attributes, a run that is cut in pieces,
 * times without seconds, a comment's paragraph id in `commentsExtended`). It was written from the files Word makes and
 * from the format's description (ECMA-376 and [MS-DOCX]); Word itself does not run here. A file that another real program
 * saved is `fixtures/returned/libreoffice.docx`.
 */
import { strToU8, unzipSync, zipSync } from 'fflate'
import { child, children, descendants, isElement, parseXml, writeXml, type XmlDocument, type XmlElement, type XmlNode } from '@nexgile/file-readers/xml'

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const W14 = 'http://schemas.microsoft.com/office/word/2010/wordml'
const W15 = 'http://schemas.microsoft.com/office/word/2012/wordml'
const COMMENTS = 'word/comments.xml'
const EXTENDED = 'word/commentsExtended.xml'

const escaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export interface By {
  author?: string
  at?: string
}
export interface CommentOptions extends By {
  /** The first occurrence of the words is 1. */
  nth?: number
  resolved?: boolean
  answers?: ({ text: string } & By)[]
}

interface Words {
  paragraph: XmlElement
  runs: XmlElement[]
}

export class WordEditor {
  private readonly parts: Record<string, Uint8Array>
  private readonly document: XmlDocument
  private ids = 9000
  private readonly comments: string[] = []
  private readonly extended: string[] = []

  constructor(
    file: Uint8Array,
    private readonly me: Required<By> = { author: 'Bob Reviewer', at: '2026-12-22T09:15:00Z' },
  ) {
    this.parts = { ...unzipSync(file) }
    this.document = parseXml(new TextDecoder().decode(this.parts['word/document.xml']!))
  }

  // ── what a person does ─────────────────────────────────────────────────────

  comment(words: string, text: string, options: CommentOptions = {}): this {
    const { paragraph, runs } = this.find(words, options.nth)
    this.addComment(paragraph, runs[0]!, paragraph, runs.at(-1)!, text, options)
    return this
  }

  /** A comment from the beginning of some words to the end of others, in another paragraph. */
  commentAcross(from: string, to: string, text: string, options: CommentOptions = {}): this {
    const [start, end] = [this.find(from), this.find(to)]
    this.addComment(start.paragraph, start.runs[0]!, end.paragraph, end.runs.at(-1)!, text, options)
    return this
  }

  /** Answers the comment that says `text`, which was in the file. */
  answer(text: string, said: string, by: By = {}): this {
    const xml = new TextDecoder().decode(this.parts[COMMENTS]!)
    const [before] = [...xml.matchAll(/<w:comment .*?<\/w:comment>/gs)].filter((m) => m[0].includes(escaped(text)))
    const id = /w:id="(\d+)"/.exec(before![0])![1]!
    let parent = /w14:paraId="(\w+)"/.exec(before![0])?.[1]
    if (!parent) {
      parent = this.paragraphId()
      const at = before![0].lastIndexOf('<w:p>')
      this.part(COMMENTS, xml.replace(before![0], `${before![0].slice(0, at)}<w:p w14:paraId="${parent}">${before![0].slice(at + 5)}`))
      this.extended.push(`<w15:commentEx w15:paraId="${parent}" w15:done="0"/>`)
    }
    const answer = String(this.ids++)
    const paraId = this.paragraphId()
    const run = descendants(this.document).find((el) => el.localName === 'commentReference' && el.getAttribute('w:id') === id)!.parentNode!
    const reference = this.element('w:r')
    reference.appendChild(this.element('w:commentReference', { 'w:id': answer }))
    this.after(run, reference)
    this.comments.push(this.commentOf(answer, paraId, said, by))
    this.extended.push(`<w15:commentEx w15:paraId="${paraId}" w15:paraIdParent="${parent}" w15:done="0"/>`)
    return this
  }

  /** Types `text` after `words`. */
  insert(words: string, text: string, by: By = {}): this {
    const last = this.find(words).runs.at(-1)!
    this.added(last, this.change('ins', [this.runLike(last, text)], by))
    return this
  }

  remove(words: string, by: By = {}): this {
    this.strike(this.find(words).runs, by)
    return this
  }

  replace(words: string, text: string, by: By = {}): this {
    const { runs } = this.find(words)
    const struck = this.strike(runs, by)
    this.added(struck, this.change('ins', [this.runLike(runs[0]!, text)], by))
    return this
  }

  /** Presses Enter at the end of the paragraph with `words` and types new ones. */
  addParagraphs(words: string, texts: readonly string[], by: By = {}): this {
    let last = this.find(words).paragraph
    for (const text of texts) {
      this.markEnd(last, 'ins', by)
      const next = this.element('w:p', { 'w:rsidR': '00A1B2C3' })
      const run = this.element('w:r')
      run.appendChild(this.text('w:t', text))
      next.appendChild(this.change('ins', [run], by))
      this.after(last, next)
      last = next
    }
    return this
  }

  /** Selects the whole paragraph with `words` and deletes it, its end too. */
  removeParagraph(words: string, by: By = {}): this {
    const { paragraph } = this.find(words)
    this.strike(descendants(paragraph).filter((el) => el.localName === 'r'), by)
    this.markEnd(paragraph, 'del', by)
    return this
  }

  /** Presses Enter before `words`: the block's bookmark goes on in the new paragraph. */
  splitBefore(words: string, by: By = {}): this {
    const { paragraph, runs } = this.find(words)
    let at: XmlNode | null = runs[0]!
    while (at.parentNode !== paragraph) at = at.parentNode!
    const next = this.element('w:p')
    while (at) {
      const following: XmlNode | null = at.nextSibling
      next.appendChild(at)
      at = following
    }
    this.markEnd(paragraph, 'ins', by)
    this.after(paragraph, next)
    return this
  }

  /** Presses Delete at the end of the paragraph with `words`: the next one goes on in it. */
  joinAfter(words: string, by: By = {}): this {
    this.markEnd(this.find(words).paragraph, 'del', by)
    return this
  }

  /** Takes out the table row with `words`, and what its cells say. */
  removeRow(words: string, by: By = {}): this {
    let row = this.find(words).paragraph
    while (row.localName !== 'tr') row = row.parentNode as XmlElement
    let look = child(row, 'trPr')
    if (!look) row.insertBefore((look = this.element('w:trPr')), row.firstChild)
    look.appendChild(this.change('del', [], by))
    this.strike(descendants(row).filter((el) => el.localName === 'r'), by)
    return this
  }

  /** Puts a picture after `words`, with what it shows. */
  picture(words: string, shows: string, by: By = {}): this {
    const last = this.find(words).runs.at(-1)!
    const run = this.element('w:r')
    const drawing = this.element('w:drawing')
    const inline = this.element('wp:inline')
    inline.appendChild(this.element('wp:docPr', { id: '77', name: 'Picture 77', descr: shows }))
    drawing.appendChild(inline)
    run.appendChild(drawing)
    this.added(last, this.change('ins', [run], by))
    return this
  }

  /** Changes words without tracking it. */
  typeOver(words: string, text: string): this {
    const [first, ...rest] = this.find(words).runs
    const t = child(first!, 't')!
    t.textContent = text
    for (const run of rest) run.parentNode!.removeChild(run)
    return this
  }

  /** Deletes a paragraph without tracking it, with the marks in it. */
  dropParagraph(words: string): this {
    const { paragraph } = this.find(words)
    paragraph.parentNode!.removeChild(paragraph)
    return this
  }

  /** Puts a part into the file, or takes it out. */
  part(name: string, content: string | null): this {
    if (content === null) delete this.parts[name]
    else this.parts[name] = strToU8(content)
    return this
  }

  /** Changes the text of a part, or of the document (`word/document.xml`) after everything else. */
  rewrite(name: string, change: (xml: string) => string): this {
    this.rewrites.push([name, change])
    return this
  }
  private readonly rewrites: [string, (xml: string) => string][] = []

  save(): Uint8Array {
    const text = (name: string) => new TextDecoder().decode(this.parts[name] ?? new Uint8Array())
    this.part('word/document.xml', writeXml(this.document))
    if (this.comments.length > 0) {
      this.addTo(COMMENTS, `<w:comments xmlns:w="${W}" xmlns:w14="${W14}">`, '</w:comments>', this.comments, 'comments', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments')
      this.addTo(EXTENDED, `<w15:commentsEx xmlns:w15="${W15}">`, '</w15:commentsEx>', this.extended, 'commentsExtended', 'http://schemas.microsoft.com/office/2011/relationships/commentsExtended')
    }
    for (const [name, change] of this.rewrites) this.part(name, change(text(name)))
    return zipSync(this.parts)
  }

  // ── how ────────────────────────────────────────────────────────────────────

  private addTo(name: string, open: string, close: string, added: readonly string[], kind: string, relation: string): void {
    const before = this.parts[name] ? new TextDecoder().decode(this.parts[name]) : null
    const last = before?.lastIndexOf('</') ?? -1
    // a part without a comment closes itself
    this.part(name, before === null || last < 0 ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${open}${added.join('')}${close}` : before.slice(0, last) + added.join('') + before.slice(last))
    const rels = new TextDecoder().decode(this.parts['word/_rels/document.xml.rels']!)
    if (!rels.includes(`relationships/${kind}"`)) this.part('word/_rels/document.xml.rels', rels.replace('</Relationships>', `<Relationship Id="rIdBob${kind}" Type="${relation}" Target="${name.slice(5)}"/></Relationships>`))
    const types = new TextDecoder().decode(this.parts['[Content_Types].xml']!)
    if (!types.includes(`/${name}"`)) this.part('[Content_Types].xml', types.replace('</Types>', `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${kind}+xml"/></Types>`))
  }

  private element(name: string, attributes: Record<string, string> = {}): XmlElement {
    const el = this.document.createElementNS(W, name)
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value)
    return el
  }

  private text(name: string, text: string): XmlElement {
    const el = this.element(name, { 'xml:space': 'preserve' })
    el.appendChild(this.document.createTextNode(text))
    return el
  }

  private after(node: XmlNode, added: XmlNode): void {
    node.parentNode!.insertBefore(added, node.nextSibling)
  }

  /** Puts an addition after `node`; Word cuts the addition of somebody else in two for it. */
  private added(node: XmlElement, addition: XmlElement): void {
    const other = node.parentNode as XmlElement
    if (other.localName !== 'ins') return this.after(node, addition)
    const rest = this.change('ins', [], { author: other.getAttribute('w:author')!, at: other.getAttribute('w:date')! })
    while (node.nextSibling) rest.appendChild(node.nextSibling)
    this.after(other, rest)
    this.after(other, addition)
  }

  private runLike(run: XmlElement, text: string): XmlElement {
    const made = this.element('w:r', { 'w:rsidR': '00D4E5F6' })
    const look = child(run, 'rPr')
    if (look) made.appendChild((look as XmlElement & { cloneNode(deep: boolean): XmlElement }).cloneNode(true))
    made.appendChild(this.text('w:t', text))
    return made
  }

  private change(name: 'ins' | 'del', runs: readonly XmlElement[], by: By): XmlElement {
    const el = this.element(`w:${name}`, { 'w:id': String(this.ids++), 'w:author': by.author ?? this.me.author, 'w:date': by.at ?? this.me.at })
    for (const run of runs) el.appendChild(run)
    return el
  }

  /** Strikes runs; answers the last deletion. */
  private strike(runs: readonly XmlElement[], by: By): XmlElement {
    let last: XmlElement | null = null
    for (const run of runs) {
      const wrapped = this.element('w:del')
      this.after(run, wrapped)
      const el = this.change('del', [run], by)
      wrapped.parentNode!.insertBefore(el, wrapped)
      wrapped.parentNode!.removeChild(wrapped)
      for (const t of children(run)) if (t.localName === 't') this.swap(t, this.text('w:delText', t.textContent ?? ''))
      last = el
    }
    return last!
  }

  private swap(old: XmlElement, next: XmlElement): void {
    old.parentNode!.insertBefore(next, old)
    old.parentNode!.removeChild(old)
  }

  /** Marks the end of a paragraph as added or taken out. */
  private markEnd(paragraph: XmlElement, name: 'ins' | 'del', by: By): void {
    let look = child(paragraph, 'pPr')
    if (!look) paragraph.insertBefore((look = this.element('w:pPr')), paragraph.firstChild)
    let marks = child(look, 'rPr')
    if (!marks) look.appendChild((marks = this.element('w:rPr')))
    marks.insertBefore(this.change(name, [], by), marks.firstChild)
  }

  private paragraphId = () => (0x10000000 + this.ids++).toString(16).toUpperCase()

  private commentOf(id: string, paraId: string, text: string, by: By): string {
    const lines = text.split('\n').map((line, n, all) => {
      const last = n === all.length - 1 ? ` w14:paraId="${paraId}" w14:textId="77777777"` : ''
      const mark = n === 0 ? '<w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:annotationRef/></w:r>' : ''
      return `<w:p${last} w:rsidR="00A1B2C3"><w:pPr><w:pStyle w:val="CommentText"/></w:pPr>${mark}<w:r><w:t xml:space="preserve">${escaped(line)}</w:t></w:r></w:p>`
    })
    return `<w:comment w:id="${id}" w:author="${escaped(by.author ?? this.me.author)}" w:date="${by.at ?? this.me.at}" w:initials="B">${lines.join('')}</w:comment>`
  }

  private addComment(startIn: XmlElement, first: XmlElement, endIn: XmlElement, last: XmlElement, text: string, options: CommentOptions): void {
    const written = [{ text, author: options.author, at: options.at }, ...(options.answers ?? [])]
    const top = (el: XmlElement, paragraph: XmlElement) => {
      let at = el
      while (at.parentNode !== paragraph) at = at.parentNode as XmlElement
      return at
    }
    const [start, end] = [top(first, startIn), top(last, endIn)]
    let behind: XmlElement = end
    let parent = ''
    for (const [i, entry] of written.entries()) {
      const id = String(this.ids++)
      const paraId = this.paragraphId()
      startIn.insertBefore(this.element('w:commentRangeStart', { 'w:id': id }), start)
      const close = this.element('w:commentRangeEnd', { 'w:id': id })
      const reference = this.element('w:r')
      reference.appendChild(this.element('w:commentReference', { 'w:id': id }))
      this.after(behind, close)
      this.after(close, reference)
      behind = reference
      this.comments.push(this.commentOf(id, paraId, entry.text, entry))
      this.extended.push(`<w15:commentEx w15:paraId="${paraId}"${i > 0 ? ` w15:paraIdParent="${parent}"` : ''} w15:done="${options.resolved ? 1 : 0}"/>`)
      if (i === 0) parent = paraId
    }
  }

  /** The runs that hold exactly `words`, cut out of the runs they are in; never in the title or the contents. */
  private find(words: string, nth = 1): Words {
    let left = nth
    for (const paragraph of descendants(this.document)) {
      if (paragraph.tagName !== 'w:p' || !descendants(paragraph).some((el) => el.localName === 'bookmarkStart')) continue
      const runs = descendants(paragraph).filter((el) => el.tagName === 'w:r' && child(el, 't') !== null)
      const whole = runs.map((r) => child(r, 't')!.textContent ?? '').join('')
      for (let at = whole.indexOf(words); at >= 0; at = whole.indexOf(words, at + 1)) if (--left === 0) return { paragraph, runs: this.cut(runs, at, at + words.length) }
    }
    throw new Error(`the file does not say ${JSON.stringify(words)}`)
  }

  private cut(runs: readonly XmlElement[], from: number, to: number): XmlElement[] {
    const out: XmlElement[] = []
    let at = 0
    for (const run of runs) {
      const t = child(run, 't')!
      const text = t.textContent ?? ''
      const [start, end] = [Math.max(from - at, 0), Math.min(to - at, text.length)]
      at += text.length
      if (start >= end) continue
      const middle = this.runLike(run, text.slice(start, end))
      if (end < text.length) this.after(run, this.runLike(run, text.slice(end)))
      this.after(run, middle)
      if (start > 0) {
        t.textContent = text.slice(0, start)
        t.setAttribute('xml:space', 'preserve')
        // Word leaves such marks where it looked at the spelling
        this.after(run, this.element('w:proofErr', { 'w:type': 'spellStart' }))
      } else run.parentNode!.removeChild(run)
      out.push(middle)
    }
    return out
  }
}

/** Whether a node is an element of Word with this name (for a test's own checks). */
export const isWordElement = (node: XmlNode | null, name: string): boolean => isElement(node) && node.namespaceURI === W && node.localName === name
