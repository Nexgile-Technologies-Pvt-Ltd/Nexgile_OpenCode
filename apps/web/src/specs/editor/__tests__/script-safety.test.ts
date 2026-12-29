/**
 * Threat model T9 (script injection through spec documents), SPC-03's unit test: what the page's editor draws itself
 * (remote carets, raw blocks and front matter, meta chips) goes into the page as text, never as HTML. A fake document
 * records every element made and throws when anything is written as HTML. The browser side (a real paste, CSP, no
 * dialog) is `specs-editor-coedit.e2e.ts` AC10/AC17.
 */
import { describe, expect, test } from 'bun:test'
import type { EditorView } from '@tiptap/pm/view'
import { N, specSchema } from '@nexgile/spec-editor'
import { renderCaret } from '../extensions'
import { createMetaChipView } from '../nodes/SpecMetaChip'
import { createTextBlockView } from '../nodes/RawBlockView'

const HOSTILE = '<img src=x onerror="alert(1)"><script>alert(2)</script>'

class FakeText {
  constructor(public data: string) {}
}

class FakeElement {
  readonly childNodes: Array<FakeElement | FakeText> = []
  readonly attributes = new Map<string, string>()
  readonly style: Record<string, string> & { setProperty(name: string, value: string): void } = Object.assign(Object.create(null) as Record<string, string>, {
    setProperty(this: Record<string, string>, name: string, value: string) {
      this[name] = value
    },
  })
  className = ''
  contentEditable = 'inherit'
  hidden = false
  type = ''
  tabIndex = 0
  value = ''
  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDocument,
  ) {}
  setAttribute(name: string, value: string) {
    if (/^on/i.test(name)) throw new Error(`an event handler attribute was set: ${name}`)
    this.attributes.set(name, String(value))
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null
  }
  append(...nodes: Array<FakeElement | FakeText | string>) {
    for (const node of nodes) this.childNodes.push(typeof node === 'string' ? new FakeText(node) : node)
  }
  addEventListener() {}
  contains(other: unknown): boolean {
    return other === this || this.childNodes.some(child => child instanceof FakeElement && child.contains(other))
  }
  focus() {}
  select() {}
  get textContent(): string {
    return this.childNodes.map(child => (child instanceof FakeText ? child.data : child.textContent)).join('')
  }
  set textContent(text: string) {
    this.childNodes.length = 0
    this.childNodes.push(new FakeText(text))
  }
  set innerHTML(_html: string) {
    throw new Error('HTML was written with innerHTML')
  }
  set outerHTML(_html: string) {
    throw new Error('HTML was written with outerHTML')
  }
  insertAdjacentHTML() {
    throw new Error('HTML was written with insertAdjacentHTML')
  }
}

class FakeDocument {
  readonly made: string[] = []
  createElement(tag: string) {
    this.made.push(tag.toLowerCase())
    return new FakeElement(tag.toLowerCase(), this)
  }
  createTextNode(data: string) {
    return new FakeText(data)
  }
}

const t = (key: string, values?: Record<string, unknown>) => (values ? `${key} ${JSON.stringify(values)}` : key)
const viewOn = (doc: FakeDocument) => ({ dom: { ownerDocument: doc }, editable: true }) as unknown as EditorView
const tags = (element: FakeElement): string[] => [element.tagName, ...element.childNodes.flatMap(child => (child instanceof FakeElement ? tags(child) : []))]

describe('script injection (T9)', () => {
  test('a remote caret shows the name someone else\'s awareness gives as text, with a colour from the palette only', () => {
    const doc = new FakeDocument()
    const caret = renderCaret({ id: 'u1', name: HOSTILE, color: 'red; background-image: url(javascript:alert(3))' }, doc as unknown as Document) as unknown as FakeElement
    expect(doc.made).toEqual(['span', 'span'])
    expect(caret.textContent).toBe(HOSTILE)
    expect(tags(caret)).toEqual(['span', 'span'])
    for (const value of [caret.style.borderColor, (caret.childNodes[0] as FakeElement).style.backgroundColor]) expect(value).toMatch(/^#[0-9a-f]{6}$/i)
  })

  test('the caret of the person\'s own other tab says so; everybody else\'s has their name', () => {
    const own = { id: 'u1', label: 'You, elsewhere' }
    const label = (id: string) => (renderCaret({ id, name: 'Olivia Owner', color: '#b45309' }, new FakeDocument() as unknown as Document, own) as unknown as FakeElement).textContent
    expect(label('u1')).toBe('You, elsewhere')
    expect(label('u2')).toBe('Olivia Owner')
  })

  test('a raw block or front matter with <script> is drawn as a label and an empty <pre><code> that ProseMirror fills with text', () => {
    const schema = specSchema('requirements')
    const node = schema.nodes[N.rawBlock]!.create(null, schema.text(HOSTILE))
    for (const kind of ['raw-block', 'front-matter', 'skill-front-matter'] as const) {
      const doc = new FakeDocument()
      const nodeView = createTextBlockView(kind, node, viewOn(doc), t)
      const dom = nodeView.dom as unknown as FakeElement
      expect(tags(dom)).toEqual(['div', 'span', 'pre', 'code'])
      expect(nodeView.contentDOM as unknown as FakeElement).toBe((dom.childNodes[1] as FakeElement).childNodes[0] as FakeElement)
      expect(dom.textContent).not.toContain('<')
    }
  })

  test('a comment is named as a note for whoever writes, also once it becomes one; any other raw block is Markdown', () => {
    const schema = specSchema('tasks')
    const block = (text: string) => schema.nodes[N.rawBlock]!.create(null, schema.text(text))
    const view = createTextBlockView('raw-block', block('<!-- Numbered tasks,\nwith sub-tasks -->'), viewOn(new FakeDocument()), t)
    const dom = view.dom as unknown as FakeElement
    const [label, pre] = dom.childNodes as [FakeElement, FakeElement]
    const said = () => [label.textContent, pre.getAttribute('aria-label'), dom.getAttribute('data-comment')]
    const [comment, markdown] = [t('specs.editor.rawBlock.comment'), t('specs.editor.rawBlock.label')]
    expect(said()).toEqual([comment, comment, 'true'])
    for (const text of ['<!-- a --> and text', '<!-- a --><script>x</script><!-- b -->', '<div>a</div>', '<!-- not closed']) {
      expect(view.update!(block(text), [], undefined as never)).toBe(true)
      expect(said()).toEqual([markdown, markdown, 'false'])
    }
    view.update!(block('  <!-- a -->\n'), [], undefined as never)
    expect(said()).toEqual([comment, comment, 'true'])
    expect(view.update!(schema.nodes[N.paragraph]!.create(), [], undefined as never)).toBe(false)
    // the front matter of a page is never one, whatever stands in it
    const front = createTextBlockView('front-matter', block('<!-- a -->'), viewOn(new FakeDocument()), t).dom as unknown as FakeElement
    expect((front.childNodes[0] as FakeElement).textContent).toBe(t('specs.editor.frontMatter.label'))
  })

  test('a meta line whose value holds HTML shows it as the chip\'s text', () => {
    const schema = specSchema('tasks')
    const node = schema.nodes[N.specMetaLine]!.create({ key: 'Requirements', value: HOSTILE, indent: '  ' })
    const doc = new FakeDocument()
    const nodeView = createMetaChipView(node, viewOn(doc), () => 0, t)
    const dom = nodeView.dom as unknown as FakeElement
    expect(tags(dom)).toEqual(['li', 'button', 'input'])
    expect((dom.childNodes[0] as FakeElement).textContent).toBe(`Requirements ${HOSTILE}`)
    nodeView.update!(schema.nodes[N.specMetaLine]!.create({ key: 'Requirements', value: `${HOSTILE}!`, indent: '  ' }), [], undefined as never)
    expect((dom.childNodes[0] as FakeElement).textContent).toBe(`Requirements ${HOSTILE}!`)
    expect(doc.made).toEqual(['li', 'button', 'input'])
  })
})
